from datetime import datetime
from sqlalchemy import (
    Column, Integer, String, Boolean, DateTime, ForeignKey, Table, UniqueConstraint
)
from sqlalchemy.orm import relationship
from db.database import Base


# ============================================================
# Authentication
# ============================================================

user_roles = Table(
    "user_roles",
    Base.metadata,
    Column("user_id", Integer, ForeignKey("users.id"), primary_key=True),
    Column("role_id", Integer, ForeignKey("roles.id"), primary_key=True),
)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True, nullable=False)
    student_id = Column(String, unique=True, nullable=True)
    employee_id = Column(String, unique=True, nullable=True)
    password_hash = Column(String, nullable=False)
    full_name = Column(String, nullable=False)
    status = Column(String, default="active")
    failed_attempts = Column(Integer, default=0)
    locked_until = Column(DateTime, nullable=True)
    last_login_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    # Student-specific
    group_id = Column(Integer, ForeignKey("student_groups.id"), nullable=True)
    sub_group = Column(String, nullable=True)

    roles = relationship("Role", secondary=user_roles, back_populates="users")
    group = relationship("StudentGroup", foreign_keys=[group_id])


class Role(Base):
    __tablename__ = "roles"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False)
    description = Column(String, nullable=True)
    users = relationship("User", secondary=user_roles, back_populates="roles")


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)
    event = Column(String, nullable=False)
    success = Column(Boolean, nullable=False)
    detail = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    token = Column(String, unique=True, nullable=False)
    expires_at = Column(DateTime, nullable=False)
    used = Column(Boolean, default=False)


# ============================================================
# Academic Hierarchy: Department → Program → Group
# ============================================================

class Department(Base):
    __tablename__ = "departments"
    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False, index=True)


class Program(Base):
    __tablename__ = "programs"
    id = Column(Integer, primary_key=True, index=True)
    program_code = Column(String, unique=True, nullable=False)
    program_name = Column(String, nullable=False, index=True)
    department_id = Column(Integer, ForeignKey("departments.id"), nullable=False)

    tracks = Column(String, nullable=True)

    department = relationship("Department")


# ============================================================
# Resources
# ============================================================

class Room(Base):
    __tablename__ = "rooms"
    id = Column(Integer, primary_key=True, index=True)
    campus = Column(String, nullable=True)
    building = Column(String, nullable=False)
    room_code = Column(String, nullable=False)
    capacity = Column(Integer, nullable=False)
    room_type = Column(String, nullable=False)
    equipment = Column(String, nullable=True)

    __table_args__ = (
        UniqueConstraint("building", "room_code", name="uq_building_room"),
    )


class Teacher(Base):
    __tablename__ = "teachers"
    id = Column(Integer, primary_key=True, index=True)
    full_name = Column(String, nullable=False)
    email = Column(String, unique=True, nullable=False, index=True)
    academic_title = Column(String, nullable=True)
    department_id = Column(Integer, ForeignKey("departments.id"), nullable=True)
    max_weekly_hours = Column(Integer, nullable=False, default=20)
    max_daily_hours = Column(Integer, nullable=False, default=4)
    qualified_subjects = Column(String, nullable=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=True)

    department = relationship("Department")
    user = relationship("User", foreign_keys=[user_id])


class StudentGroup(Base):
    __tablename__ = "student_groups"

    id = Column(Integer, primary_key=True, index=True)
    group_code = Column(String, unique=True, nullable=False, index=True)
    program_id = Column(Integer, ForeignKey("programs.id"), nullable=True)
    enrollment_year = Column(Integer, nullable=True)
    year_override = Column(Integer, nullable=True)
    student_count = Column(Integer, default=0)

    sub_group_count = Column(Integer, default=3, nullable=False)
    track = Column(String, nullable=True)

    program = relationship("Program")


class Course(Base):
    __tablename__ = "courses"
    id = Column(Integer, primary_key=True, index=True)
    course_code = Column(String, unique=True, nullable=False, index=True)
    course_name = Column(String, nullable=False)
    credits = Column(Integer, nullable=False, default=5)
    semester_level = Column(String, nullable=True)
    total_hours = Column(Integer, nullable=False)
    lecture_hours = Column(Integer, default=0)
    practice_hours = Column(Integer, default=0)
    lab_hours = Column(Integer, default=0)
    department_id = Column(Integer, ForeignKey("departments.id"), nullable=True)

    program_id = Column(Integer, ForeignKey("programs.id"), nullable=False, index=True)
    is_elective = Column(Boolean, default=False, nullable=False)
    track = Column(String, nullable=True)

    department = relationship("Department")
    program = relationship("Program")


# ============================================================
# Time / Semesters / Availability
# ============================================================

class Semester(Base):
    __tablename__ = "semesters"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, nullable=False, index=True)
    academic_year = Column(Integer, nullable=False)
    term = Column(String, nullable=False)
    start_date = Column(String, nullable=False)
    end_date = Column(String, nullable=False)
    is_active = Column(Boolean, default=False)

    is_published = Column(Boolean, default=False)

    created_at = Column(DateTime, default=datetime.utcnow)


class TimeSlot(Base):
    __tablename__ = "time_slots"
    id = Column(Integer, primary_key=True, index=True)
    slot_label = Column(String, unique=True, nullable=False, index=True)
    sort_order = Column(Integer, default=0)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=datetime.utcnow)


class TeacherAvailability(Base):
    __tablename__ = "teacher_availability"
    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), unique=True, nullable=False)
    matrix_json = Column(String, nullable=False, default="{}")
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class PreferenceWindow(Base):
    __tablename__ = "preference_windows"
    id = Column(Integer, primary_key=True, index=True)
    semester = Column(String, nullable=False, default="Current")
    is_frozen = Column(Boolean, default=False)
    freeze_date = Column(DateTime, nullable=True)


# ============================================================
# Constraints
# ============================================================

class Constraint(Base):
    __tablename__ = "constraints"
    id = Column(Integer, primary_key=True, index=True)
    constraint_type = Column(String, unique=True, nullable=False, index=True)
    is_active = Column(Boolean, default=True)
    config_json = Column(String, nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class SoftConstraint(Base):
    __tablename__ = "soft_constraints"
    id = Column(Integer, primary_key=True, index=True)
    constraint_key = Column(String, unique=True, nullable=False, index=True)
    display_name = Column(String, nullable=False)
    description = Column(String, nullable=True)
    weight = Column(Integer, default=5)
    is_enabled = Column(Boolean, default=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


# ============================================================
# Schedule Output
# ============================================================

class ScheduleEntry(Base):
    __tablename__ = "schedule_entries"
    id = Column(Integer, primary_key=True, index=True)
    day = Column(String, nullable=False)
    session_type = Column(String, nullable=True)

    sub_group = Column(String, nullable=True)

    time_slot_id = Column(Integer, ForeignKey("time_slots.id"), nullable=True)
    course_id = Column(Integer, ForeignKey("courses.id"), nullable=True)
    room_id = Column(Integer, ForeignKey("rooms.id"), nullable=True)
    teacher_id = Column(Integer, ForeignKey("teachers.id"), nullable=True)
    group_id = Column(Integer, ForeignKey("student_groups.id"), nullable=True)
    semester_id = Column(Integer, ForeignKey("semesters.id"), nullable=True)

    created_at = Column(DateTime, default=datetime.utcnow)

    time_slot = relationship("TimeSlot")
    course = relationship("Course")
    room = relationship("Room")
    teacher = relationship("Teacher")
    group = relationship("StudentGroup")
    semester = relationship("Semester")


class ScheduleApproval(Base):
    """Which draft of a semester the admin approved (US19). The fingerprint makes any later edit void it."""
    __tablename__ = "schedule_approvals"
    semester_id = Column(Integer, primary_key=True)
    fingerprint = Column(String, nullable=False)
    approved_by = Column(Integer, nullable=True)
    approved_at = Column(DateTime, default=datetime.utcnow)


# ============================================================
# Change Requests (US24)
# ============================================================

class ChangeRequest(Base):
    __tablename__ = "change_requests"
    id = Column(Integer, primary_key=True, index=True)
    entry_id = Column(Integer, ForeignKey("schedule_entries.id"), nullable=False)
    requester_id = Column(Integer, ForeignKey("users.id"), nullable=False)
    reason = Column(String, nullable=False)
    status = Column(String, default="pending")
    admin_note = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    is_read = Column(Boolean, default=False)

    entry = relationship("ScheduleEntry")
    requester = relationship("User")


class FacultyRoomBooking(Base):
    __tablename__ = "faculty_room_bookings"
    id = Column(Integer, primary_key=True, index=True)
    teacher_id = Column(Integer, ForeignKey("teachers.id"), nullable=False)
    room_id = Column(Integer, ForeignKey("rooms.id"), nullable=False)
    day = Column(String, nullable=False)
    time_slot_id = Column(Integer, ForeignKey("time_slots.id"), nullable=False)
    reason = Column(String, nullable=False)
    admin_note = Column(String, nullable=True)
    status = Column(String, default="pending")  # pending, approved, rejected
    teacher_notified = Column(Boolean, default=True) # ★ True 表示已通知或无变化，False 表示有新结果未查看
    created_at = Column(DateTime, default=datetime.utcnow)

    teacher = relationship("Teacher")
    room = relationship("Room")
    time_slot = relationship("TimeSlot")