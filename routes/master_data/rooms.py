from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from typing import Literal
from db.database import get_db
from routes.core.auth import get_current_user, require_role
from db.models import Room, ScheduleEntry, User, TimeSlot, Teacher, FacultyRoomBooking
from services.audit import log_event
from services.semester_logic import get_active_semester

router = APIRouter(prefix="/rooms", tags=["rooms"])

ROOM_TYPES = [
    "Lecture Hall", "Computer Lab", "Physics Lab", "Seminar Room", "Regular Classroom", "Office"
]


class RoomRequest(BaseModel):
    campus: str | None = None
    building: str = Field(min_length=1)
    room_code: str = Field(min_length=1)
    capacity: int = Field(gt=0)
    room_type: str
    equipment: str | None = None


def room_to_dict(r: Room):
    return {
        "id": r.id, "campus": r.campus, "building": r.building, "room_code": r.room_code,
        "capacity": r.capacity, "room_type": r.room_type, "equipment": r.equipment,
    }


@router.get("")
def list_rooms(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rooms = db.query(Room).order_by(Room.building, Room.room_code).all()
    return [room_to_dict(r) for r in rooms]


@router.get("/types")
def get_room_types():
    return ROOM_TYPES


@router.post("")
def create_room(data: RoomRequest, admin: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    if data.room_type not in ROOM_TYPES:
        raise HTTPException(status_code=400, detail="Invalid room type")
    dup = db.query(Room).filter_by(building=data.building, room_code=data.room_code).first()
    if dup:
        raise HTTPException(status_code=400, detail="Room code already exists in this building")
    room = Room(campus=data.campus, building=data.building, room_code=data.room_code, capacity=data.capacity,
                room_type=data.room_type, equipment=data.equipment)
    db.add(room);
    db.commit();
    db.refresh(room)
    log_event(db, admin.id, "room_created", True, f"{data.building}-{data.room_code}")
    return room_to_dict(room)


@router.put("/{room_id}")
def update_room(room_id: int, data: RoomRequest, admin: User = Depends(require_role("admin")),
                db: Session = Depends(get_db)):
    room = db.query(Room).filter_by(id=room_id).first()
    if not room: raise HTTPException(status_code=404, detail="Room not found")
    if data.room_type not in ROOM_TYPES: raise HTTPException(status_code=400, detail="Invalid room type")
    dup = db.query(Room).filter(Room.building == data.building, Room.room_code == data.room_code,
                                Room.id != room_id).first()
    if dup: raise HTTPException(status_code=400, detail="Room code already exists in this building")
    room.campus = data.campus;
    room.building = data.building;
    room.room_code = data.room_code
    room.capacity = data.capacity;
    room.room_type = data.room_type;
    room.equipment = data.equipment
    db.commit();
    db.refresh(room)
    log_event(db, admin.id, "room_updated", True, f"room_id={room_id}")
    return room_to_dict(room)


@router.delete("/{room_id}")
def delete_room(room_id: int, admin: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    room = db.query(Room).filter_by(id=room_id).first()
    if not room: raise HTTPException(status_code=404, detail="Room not found")
    db.delete(room);
    db.commit()
    log_event(db, admin.id, "room_deleted", True, f"room_id={room_id}")
    return {"message": "Room deleted"}


# ============================================================
# 查询空闲教室
# ============================================================
class VacancyRequest(BaseModel):
    day: Literal["Mon", "Tue", "Wed", "Thu", "Fri"]
    time_slot: str


@router.post("/vacancy")
def search_vacancy(data: VacancyRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    all_rooms = db.query(Room).all()
    slot = db.query(TimeSlot).filter_by(slot_label=data.time_slot).first()
    if not slot: raise HTTPException(status_code=400, detail="Invalid time slot")

    occupied_entries = db.query(ScheduleEntry).filter_by(day=data.day, time_slot_id=slot.id).all()
    occupied_room_ids = {e.room_id for e in occupied_entries if e.room_id}

    booked_rooms = db.query(FacultyRoomBooking).filter_by(day=data.day, time_slot_id=slot.id, status="approved").all()
    for b in booked_rooms:
        occupied_room_ids.add(b.room_id)

    available_rooms = [r for r in all_rooms if r.id not in occupied_room_ids]
    return [room_to_dict(r) for r in available_rooms]


# ============================================================
# 老师提交申请 (包含防重复逻辑)
# ============================================================
class BookingRequestCreate(BaseModel):
    room_id: int
    day: Literal["Mon", "Tue", "Wed", "Thu", "Fri"]
    time_slot: str
    reason: str


@router.post("/booking-request")
def submit_booking_request(data: BookingRequestCreate, user: User = Depends(get_current_user),
                           db: Session = Depends(get_db)):
    teacher = db.query(Teacher).filter((Teacher.user_id == user.id) | (Teacher.email == user.email)).first()
    if not teacher:
        raise HTTPException(status_code=403, detail="Only faculty members can request a room.")

    slot = db.query(TimeSlot).filter_by(slot_label=data.time_slot).first()
    if not slot: raise HTTPException(status_code=400, detail="Invalid time slot")

    is_occupied = db.query(ScheduleEntry).filter_by(day=data.day, time_slot_id=slot.id, room_id=data.room_id).first()
    is_booked = db.query(FacultyRoomBooking).filter_by(day=data.day, time_slot_id=slot.id, room_id=data.room_id,
                                                       status="approved").first()
    if is_occupied or is_booked:
        raise HTTPException(status_code=400, detail="This room is no longer available.")

    # ★ 防重复：检查该老师在同一时间是否已经有 pending 或 approved 的申请
    existing_req = db.query(FacultyRoomBooking).filter_by(
        teacher_id=teacher.id, day=data.day, time_slot_id=slot.id
    ).filter(FacultyRoomBooking.status.in_(["pending", "approved"])).first()

    if existing_req:
        raise HTTPException(status_code=400,
                            detail="You already have a pending or approved request for this time slot. You cannot request another room at the same time.")

    req = FacultyRoomBooking(
        teacher_id=teacher.id, room_id=data.room_id, day=data.day,
        time_slot_id=slot.id, reason=data.reason.strip(), status="pending", teacher_notified=True
    )
    db.add(req);
    db.commit()
    return {"message": "Booking request submitted successfully."}


# ============================================================
# 管理员获取待处理列表 & 审批
# ============================================================
@router.get("/booking-requests")
def get_booking_requests(admin: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    reqs = db.query(FacultyRoomBooking).filter_by(status="pending").order_by(FacultyRoomBooking.created_at.desc()).all()
    result = []
    for r in reqs:
        result.append({
            "id": r.id, "room_name": f"{r.room.building} - {r.room.room_code}" if r.room else "-",
            "teacher_name": r.teacher.full_name if r.teacher else "-", "day": r.day,
            "time_slot": r.time_slot.slot_label if r.time_slot else "-",
            "reason": r.reason, "created_at": r.created_at.isoformat()
        })
    return result


class BookingUpdateRequest(BaseModel):
    status: Literal["approved", "rejected"]


@router.put("/booking-requests/{req_id}")
def update_booking_request(req_id: int, data: BookingUpdateRequest, admin: User = Depends(require_role("admin")),
                           db: Session = Depends(get_db)):
    req = db.query(FacultyRoomBooking).filter_by(id=req_id).first()
    if not req: raise HTTPException(status_code=404, detail="Request not found")
    if req.status != "pending": raise HTTPException(status_code=400, detail="Already processed")

    req.status = data.status
    req.teacher_notified = False  # ★ 触发老师通知

    if data.status == "approved":
        active = get_active_semester(db)
        entry = ScheduleEntry(
            day=req.day, time_slot_id=req.time_slot_id, course_id=None,
            session_type="faculty_booking", room_id=req.room_id, teacher_id=req.teacher_id,
            group_id=None, semester_id=active.id if active else None
        )
        db.add(entry)

    db.commit()
    log_event(db, admin.id, "faculty_booking_decided", True, f"req_id={req_id}, status={data.status}")
    return {"message": f"Booking {data.status} successfully"}


# ============================================================
# 管理员撤销预约
# ============================================================
class RevokeBookingRequest(BaseModel):
    entry_id: int
    reason: str


@router.post("/revoke-booking")
def revoke_booking(data: RevokeBookingRequest, admin: User = Depends(require_role("admin")),
                   db: Session = Depends(get_db)):
    entry = db.query(ScheduleEntry).filter_by(id=data.entry_id).first()
    if not entry or entry.session_type != "faculty_booking":
        raise HTTPException(status_code=400, detail="Invalid booking entry.")

    booking = db.query(FacultyRoomBooking).filter_by(
        teacher_id=entry.teacher_id, room_id=entry.room_id, day=entry.day,
        time_slot_id=entry.time_slot_id, status="approved"
    ).first()

    if booking:
        booking.status = "rejected"
        booking.admin_note = data.reason
        booking.teacher_notified = False  # ★ 触发老师通知

    db.delete(entry)
    db.commit()
    log_event(db, admin.id, "faculty_booking_revoked", True, f"entry_id={data.entry_id}, reason={data.reason}")
    return {"message": "Booking revoked successfully."}


# ============================================================
# 老师获取通知 & 标记已读
# ============================================================
@router.get("/booking-notifications")
def get_booking_notifications(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    teacher = db.query(Teacher).filter((Teacher.user_id == user.id) | (Teacher.email == user.email)).first()
    if not teacher: return []

    reqs = db.query(FacultyRoomBooking).filter_by(teacher_id=teacher.id, teacher_notified=False).all()

    result = []
    for r in reqs:
        result.append({
            "id": r.id,
            "room_name": f"{r.room.building} - {r.room.room_code}" if r.room else "-",
            "day": r.day,
            "time_slot": r.time_slot.slot_label if r.time_slot else "-",
            "status": r.status,
            "admin_note": r.admin_note
        })
    return result


@router.put("/booking-notifications/{req_id}/read")
def mark_booking_notification_read(req_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    req = db.query(FacultyRoomBooking).filter_by(id=req_id).first()
    if req:
        req.teacher_notified = True
        db.commit()
    return {"message": "Read"}