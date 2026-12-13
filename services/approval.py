"""A draft stays approved only while its classes are exactly the ones that were approved."""
import hashlib
import json
from datetime import datetime

from db.models import ScheduleApproval, ScheduleEntry


def draft_fingerprint(db, semester_id):
    rows = db.query(ScheduleEntry).filter_by(semester_id=semester_id).order_by(ScheduleEntry.id).all()
    data = [[e.id, e.day, e.time_slot_id, e.room_id, e.teacher_id, e.group_id, e.sub_group,
             e.course_id, e.session_type]
            for e in rows if e.session_type != "faculty_booking"]
    return hashlib.sha256(json.dumps(data).encode()).hexdigest()


def is_approved(db, semester_id):
    row = db.get(ScheduleApproval, semester_id)
    return bool(row) and row.fingerprint == draft_fingerprint(db, semester_id)


def approve(db, semester_id, user_id):
    row = db.get(ScheduleApproval, semester_id) or ScheduleApproval(semester_id=semester_id)
    row.fingerprint = draft_fingerprint(db, semester_id)
    row.approved_by = user_id
    row.approved_at = datetime.utcnow()
    db.add(row)
