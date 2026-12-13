from datetime import datetime
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from collections import defaultdict
from db.database import get_db
from db.models import User, ScheduleEntry, Room, Course, StudentGroup, Teacher, TimeSlot
from routes.core.auth import get_current_user, require_role
from routes.scheduling.conflicts import scan_conflicts
from services.time_slots import get_active_slots
from services.semester_logic import get_active_semester
from services.scoring import score_schedule, saved_entries

router = APIRouter(prefix="/dashboard", tags=["dashboard"])

DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"]


def today_abbrev():
    wd = datetime.now().weekday()
    if wd >= 5: return "Mon"
    return DAYS[wd]


def _slot_label(e): return e.time_slot.slot_label if e.time_slot else None


def _room_code(e): return e.room.room_code if e.room else None


def _course_code(e): return e.course.course_code if e.course else None


def _teacher_name(e): return e.teacher.full_name if e.teacher else None


def _group_code(e): return e.group.group_code if e.group else None


@router.get("/summary")
def summary(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    active = get_active_semester(db)
    roles = [r.name for r in user.roles]
    today = today_abbrev()
    slots = get_active_slots(db) or []

    if active:
        if "admin" not in roles and not active.is_published:
            all_entries = []
        else:
            all_entries = db.query(ScheduleEntry).filter_by(semester_id=active.id).all()
    else:
        all_entries = []

    base = {
        "user": {"full_name": user.full_name, "email": user.email, "roles": roles},
    }

    # ================= 👑 管理员视角 =================
    if "admin" in roles:
        conflict_info = scan_conflicts(db)
        total_rooms = db.query(Room).count()
        total_capacity = len(DAYS) * len(slots) * max(total_rooms, 1)
        used_slots = len(set((e.room_id, e.day, e.time_slot_id) for e in all_entries if e.room_id))

        base["role"] = "admin"
        base["admin"] = {
            "total_courses": db.query(Course).count(),
            "total_teachers": db.query(Teacher).count(),
            "total_groups": db.query(StudentGroup).count(),
            "active_conflicts": conflict_info["error_count"],
            "utilization": round(used_slots / total_capacity * 100, 1) if total_capacity else 0,
            "generation_status": "Completed" if len(all_entries) > 0 else "Not Started",
            "constraint_score": 0 if conflict_info["error_count"] else score_schedule(db, saved_entries(all_entries))["score"]
        }


    # ================= 👨‍🏫 Teacher Dashboard =================

    elif "teacher" in roles:

        # 1. Find the teacher account

        teacher = db.query(Teacher).filter(

            (Teacher.user_id == user.id) |

            (Teacher.email == user.email)

        ).first()

        # 2. Get only this teacher's schedule entries

        my_entries = [

            e for e in all_entries

            if teacher is not None

               and e.teacher_id == teacher.id

        ]

        # 3. Filter today's classes

        today_entries = [

            e for e in my_entries

            if e.day == today

        ]

        # 4. Sort today's classes by time slot

        today_sorted = sorted(

            today_entries,

            key=lambda e: (

                slots.index(_slot_label(e))

                if _slot_label(e) in slots

                else 999

            )

        )

        # 5. Find the next upcoming or currently ongoing class

        now_str = datetime.now().strftime("%H:%M")

        next_class_entry = None

        for e in today_sorted:

            label = _slot_label(e)

            if not label or "-" not in label:
                continue

            start_time, end_time = [

                t.strip() for t in label.split("-", 1)

            ]

            # Include a class that is currently in progress

            if start_time <= now_str < end_time:
                next_class_entry = e

                break

            # Otherwise, find the next upcoming class

            if start_time > now_str:
                next_class_entry = e

                break

        # 6. Build teacher dashboard response

        base["role"] = "teacher"

        base["teacher"] = {

            "weekly_hours": len(my_entries),

            "today_classes": len(today_entries),

            "next_class": {

                "course": (

                    _course_code(next_class_entry)

                    if next_class_entry else "-"

                ),

                "room": (

                    _room_code(next_class_entry)

                    if next_class_entry else "-"

                ),

                "time": (

                    _slot_label(next_class_entry)

                    if next_class_entry else "No more classes"

                ),

            },

            "weekly_schedule": [

                {

                    "day": e.day,

                    "time": _slot_label(e),

                    "course": _course_code(e),

                    "room": _room_code(e),

                    "group": _group_code(e),

                }

                for e in my_entries

            ]

        }

    # ================= 👨‍🎓 学生视角 =================

    else:

        # 1. Get all entries belonging to the student's group

        my_entries = [

            e for e in all_entries

            if user.group_id is not None and e.group_id == user.group_id

        ]

        # 2. Filter subgroup-specific sessions

        # Common sessions are visible to all students.

        # Subgroup sessions are visible only to the matching subgroup.

        student_sub_group = (

            str(user.sub_group).strip()

            if user.sub_group is not None

            else None

        )

        my_entries = [

            e for e in my_entries

            if (

                    e.sub_group is None

                    or (

                            student_sub_group is not None

                            and str(e.sub_group).strip() == student_sub_group

                    )

            )

        ]

        # 3. Filter today's classes

        today_entries = [

            e for e in my_entries

            if e.day == today

        ]

        # 4. Sort today's classes by time

        today_sorted = sorted(

            today_entries,

            key=lambda e: (

                slots.index(_slot_label(e))

                if _slot_label(e) in slots

                else 99

            )

        )

        # 5. Find the next upcoming class

        now_str = datetime.now().strftime("%H:%M")

        next_class_entry = None

        for e in today_sorted:

            label = _slot_label(e)

            if label:

                start_time = label.split("-")[0].strip()

                if start_time > now_str:
                    next_class_entry = e

                    break

        # 6. Build student dashboard response

        base["role"] = "student"

        base["student"] = {

            "today_classes": len(today_entries),

            "next_class": {

                "course": _course_code(next_class_entry) if next_class_entry else "-",

                "room": _room_code(next_class_entry) if next_class_entry else "-",

                "time": _slot_label(next_class_entry) if next_class_entry else "No more classes",

            },

            "today_schedule": [

                {

                    "time": _slot_label(e),

                    "course": _course_code(e),

                    "room": _room_code(e),

                    "teacher": _teacher_name(e)

                }

                for e in today_sorted

            ]

        }

    return base

# ============================================================
# ★ US28: Teacher Workload Report
# ============================================================
@router.get("/teacher-workload")
def get_teacher_workload(admin: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    active = get_active_semester(db)
    if not active or not active.is_published:
        return []

    teachers = db.query(Teacher).all()
    entries = db.query(ScheduleEntry).filter_by(semester_id=active.id).all()

    workload_map = {t.id: 0 for t in teachers}
    for e in entries:
        if e.teacher_id in workload_map and e.session_type != "faculty_booking":
            workload_map[e.teacher_id] += 1

    result = []
    for t in teachers:
        current = workload_map[t.id]
        result.append({
            "id": t.id,
            "name": t.full_name,
            "department": t.department.name if t.department else "Unassigned",
            "current_hours": current,
            "max_hours": t.max_weekly_hours
        })

    result.sort(key=lambda x: x["current_hours"], reverse=True)
    return result


# ============================================================
# ★ US30: Classroom Utilization Analytics
# ============================================================
@router.get("/room-utilization")
def get_room_utilization(admin: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    active = get_active_semester(db)
    if not active or not active.is_published: return []

    rooms = db.query(Room).all()
    entries = db.query(ScheduleEntry).filter_by(semester_id=active.id).all()
    slots = get_active_slots(db) or []

    max_slots = len(DAYS) * len(slots)
    room_stats = {r.id: {"room": r, "used": 0} for r in rooms}

    for e in entries:
        if e.room_id in room_stats:
            room_stats[e.room_id]["used"] += 1

    result = []
    for rid, data in room_stats.items():
        r = data["room"]
        used = data["used"]
        util = round((used / max_slots) * 100, 1) if max_slots > 0 else 0
        result.append({
            "room_id": r.id,
            "room_name": f"{r.building} - {r.room_code}",
            "capacity": r.capacity,
            "room_type": r.room_type,
            "used_hours": used,
            "max_hours": max_slots,
            "utilization": util
        })
    result.sort(key=lambda x: x["utilization"], reverse=True)
    return result


# ============================================================
# ★ US31: Student Schedule Gap Analysis (升级版详细数据)
# ============================================================
@router.get("/student-gaps")
def get_student_gaps(admin: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    active = get_active_semester(db)
    if not active: return []

    groups = db.query(StudentGroup).all()
    entries = db.query(ScheduleEntry).filter_by(semester_id=active.id).all()

    all_slots_db = db.query(TimeSlot).order_by(TimeSlot.sort_order).all()
    slot_order_map = {s.id: s.sort_order for s in all_slots_db}
    slot_label_map = {s.sort_order: s.slot_label for s in all_slots_db}

    schedules = defaultdict(lambda: defaultdict(set))
    for e in entries:
        if e.group_id and e.time_slot_id:
            order = slot_order_map.get(e.time_slot_id)
            if order is not None:
                schedules[e.group_id][e.day].add(order)

    result = []
    # ★ 遍历所有学生组，包括没排课的
    for g in groups:
        gid = g.id
        total_gaps = 0
        gap_details = []

        days_data = schedules.get(gid, {})
        total_classes = sum(len(orders) for orders in days_data.values())

        for day, orders in days_data.items():
            if len(orders) > 1:
                sorted_orders = sorted(orders)
                for i in range(len(sorted_orders) - 1):
                    current_o = sorted_orders[i]
                    next_o = sorted_orders[i + 1]
                    if next_o - current_o > 1:
                        gap_count = next_o - current_o - 1
                        start_time = slot_label_map.get(current_o, "").split("-")[1]
                        end_time = slot_label_map.get(next_o, "").split("-")[0]

                        total_gaps += gap_count
                        gap_details.append({
                            "day": day,
                            "start_time": start_time,
                            "end_time": end_time,
                            "slots": gap_count
                        })

        day_order = {"Mon": 1, "Tue": 2, "Wed": 3, "Thu": 4, "Fri": 5}
        gap_details.sort(key=lambda x: (day_order.get(x["day"], 9), x["start_time"]))

        result.append({
            "group_code": g.group_code,
            "total_classes": total_classes,
            "total_gaps": total_gaps,
            "details": gap_details
        })

    # 排序逻辑：有课的优先，然后按空隙数降序，最后按名字排序
    result.sort(key=lambda x: (x["total_classes"] == 0, -x["total_gaps"], x["group_code"]))
    return result