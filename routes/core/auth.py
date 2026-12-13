from datetime import datetime, timedelta
import logging
import random
import re
from urllib.parse import urlencode
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Header
from pydantic import BaseModel, Field, field_validator
from jwt import InvalidTokenError
from sqlalchemy.orm import Session
import secrets

from config import MAX_FAILED, LOCK_MINUTES
from db.database import get_db
from db.models import User, Role, Program, StudentGroup, Teacher, PasswordResetToken
from services.security import (
    hash_password, verify_password, create_access_token, decode_token
)
from services.audit import log_event
from services.mailer import app_base_url, send_password_reset, smtp_configured

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)


class LoginRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=256)


class CreateUserRequest(BaseModel):
    role: str
    full_name: str
    email: str | None = None
    enrollment_year: int | None = None
    program_id: int | None = None
    track: str | None = None


def find_user(db: Session, identifier: str):
    return db.query(User).filter(
        (User.email == identifier) |
        (User.student_id == identifier) |
        (User.employee_id == identifier)
    ).first()


def get_current_user(authorization: str = Header(None), db: Session = Depends(get_db)):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Not authenticated")
    token = authorization.removeprefix("Bearer ").strip()
    try:
        payload = decode_token(token)
        user_id = int(payload["sub"])
    except (InvalidTokenError, ValueError, TypeError, KeyError):
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    user = db.query(User).filter_by(id=user_id).first()
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    if user.status != "active":
        raise HTTPException(status_code=403, detail="Account is not active")
    return user


def require_role(role: str):
    def checker(user: User = Depends(get_current_user)):
        if role not in [r.name for r in user.roles]:
            raise HTTPException(status_code=403, detail="Forbidden")
        return user

    return checker


@router.post("/login")
def login(data: LoginRequest, db: Session = Depends(get_db)):
    user = find_user(db, data.identifier)
    if not user:
        log_event(db, None, "login_failed", False, "user not found")
        raise HTTPException(status_code=401, detail="Invalid email or password")
    if user.status == "locked" and user.locked_until and user.locked_until > datetime.utcnow():
        raise HTTPException(status_code=403, detail="Account locked. Try again later.")
    if not verify_password(data.password, user.password_hash):
        user.failed_attempts += 1
        if user.failed_attempts >= MAX_FAILED:
            user.status = "locked"
            user.locked_until = datetime.utcnow() + timedelta(minutes=LOCK_MINUTES)
        db.commit()
        raise HTTPException(status_code=401, detail="Invalid email or password")

    user.failed_attempts = 0
    user.status = "active"
    user.locked_until = None
    user.last_login_at = datetime.utcnow()
    roles = [r.name for r in user.roles]
    token = create_access_token(user.id, roles)
    log_event(db, user.id, "login_success", True)
    db.commit()

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": user.id, "email": user.email, "full_name": user.full_name, "roles": roles},
    }


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return {"id": user.id, "email": user.email, "full_name": user.full_name, "roles": [r.name for r in user.roles]}


@router.post("/logout")
def logout(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    log_event(db, user.id, "logout", True)
    return {"message": "Logged out"}


# ============================================================
# Admin: User Management
# ============================================================

@router.get("/admin/users")
def admin_users(user: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    users = db.query(User).all()
    return [
        {
            "id": u.id, "email": u.email, "full_name": u.full_name,
            "roles": [r.name for r in u.roles], "status": u.status,
        } for u in users
    ]


@router.post("/admin/users")
def create_user(data: CreateUserRequest, admin: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    role_name = data.role.lower()
    role = db.query(Role).filter_by(name=role_name).first()
    if not role:
        raise HTTPException(status_code=400, detail="Invalid role")

    final_email = None
    student_id = None
    group_id = None
    group_code_str = None
    sub_group = None # ★ 新增变量
    default_password = "Password123!"

    # ================= 如果是学生 =================
    if role_name == "student":
        if not data.enrollment_year or not data.program_id:
            raise HTTPException(status_code=400, detail="Student requires enrollment_year and program_id")

        program = db.query(Program).filter_by(id=data.program_id).first()
        if not program:
            raise HTTPException(status_code=400, detail="Program not found")

        # 1. 拼接 Group Code
        prog_prefix = "IS" if "Information" in program.program_name else "CS"
        year_short = str(data.enrollment_year)[-2:]
        track_str = data.track or ""
        target_group_code = f"{prog_prefix}-{year_short}-{track_str}".strip("-")

        group = db.query(StudentGroup).filter_by(group_code=target_group_code).first()
        if not group:
            raise HTTPException(status_code=400,
                                detail=f"Target group '{target_group_code}' does not exist in the system.")

        group_id = group.id
        group_code_str = group.group_code
        group.student_count += 1  # ★ 组内人数+1

        # ★ 新增：自动分配一个子组
        sub_group = str(random.randint(1, group.sub_group_count))

        # 2. 生成绝对不重复的学号
        while True:
            rand_digits = random.randint(100, 999)
            new_sid = f"{year_short}{program.program_code}{rand_digits}"
            if not db.query(User).filter_by(student_id=new_sid).first():
                student_id = new_sid
                break

        # A real address lets the student receive the password-reset link; without one, keep the generated address.
        final_email = (data.email or "").strip().lower()
        if not final_email:
            final_email = f"{student_id}@sdu.edu.kz"
        elif len(final_email) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", final_email):
            raise HTTPException(status_code=400, detail="Enter a valid email address")
        elif db.query(User).filter_by(email=final_email).first():
            raise HTTPException(status_code=400, detail="Email already exists")
        default_password = "Student123!"

        # ================= 如果是老师/管理员 =================
    else:
        if not data.email:
            raise HTTPException(status_code=400, detail="Email is required for teachers and admins")

        raw_email = data.email.strip().lower()
        if "@" in raw_email:
            raw_email = raw_email.split("@")[0]

        final_email = f"{raw_email}@sdu.edu.kz"

        if db.query(User).filter_by(email=final_email).first():
            raise HTTPException(status_code=400, detail="Email prefix already exists")

        default_password = "Teacher123!" if role_name == "teacher" else "Admin123!"

    # ================= 创建 User =================
    user = User(
        email=final_email,
        full_name=data.full_name,
        password_hash=hash_password(default_password),
        status="active",
        student_id=student_id,
        employee_id=None,
        group_id=group_id,
        sub_group=sub_group, # ★ 新增：存入子组
    )
    user.roles.append(role)
    db.add(user)
    db.flush()

    # ================= 如果是老师，同步创建空档案 =================
    if role_name == "teacher":
        t = Teacher(
            full_name=data.full_name,
            email=final_email,
            department_id=None,
            max_weekly_hours=0,
            max_daily_hours=0,
            qualified_subjects=None,
            user_id=user.id
        )
        db.add(t)

    db.commit()
    db.refresh(user)
    log_event(db, admin.id, "user_created", True, f"created {final_email}")

    return {
        "message": "User created",
        "user": {
            "email": user.email,
            "student_id": student_id,
            "group_code": group_code_str,
            "sub_group": sub_group, # ★ 把子组也返回给前端展示
            "default_password": default_password
        }
    }




# ... 保留之前的代码 ...

# ============================================================
# ★ 安全版：Change Password
# ============================================================
class ChangePasswordRequest(BaseModel):
    old_password: str
    new_password: str


@router.post("/change-password")
def change_password(data: ChangePasswordRequest, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(data.old_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Incorrect old password.")
    if len(data.new_password) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters.")

    user.password_hash = hash_password(data.new_password)
    db.commit()
    log_event(db, user.id, "password_changed", True)
    return {"message": "Password changed successfully."}


# ============================================================
# ★ 安全版：Forget Password (Request Token)
# ============================================================
class ForgetPasswordRequest(BaseModel):
    email: str


@router.post("/forget-password")
def forget_password(data: ForgetPasswordRequest, background: BackgroundTasks, db: Session = Depends(get_db)):
    # Same answer whether or not the account exists, and the token only ever leaves by e-mail.
    answer = {"message": "If the email exists, a reset link has been sent."}
    user = db.query(User).filter_by(email=data.email.strip().lower()).first()
    if not user:
        return answer

    now = datetime.utcnow()
    unused = db.query(PasswordResetToken).filter_by(user_id=user.id, used=False)
    # At most one message per minute per account (a token lives 15 minutes).
    if unused.filter(PasswordResetToken.expires_at > now + timedelta(minutes=14)).first():
        return answer
    unused.update({"used": True})

    token_str = secrets.token_urlsafe(32)
    db.add(PasswordResetToken(user_id=user.id, token=token_str, expires_at=now + timedelta(minutes=15)))
    db.commit()
    log_event(db, user.id, "password_reset_requested", True)

    base = app_base_url()
    # In the URL fragment, so the token does not reach server or proxy logs.
    link = f"{base}/reset-password.html#{urlencode({'email': user.email, 'token': token_str})}"
    if smtp_configured():
        background.add_task(send_password_reset, user.email, link)
    elif base.startswith(("http://127.0.0.1", "http://localhost")):
        print(f"SMTP is not configured. Local reset link: {link}")
    else:
        logger.error("SMTP is not configured, so the password reset e-mail was not sent")
    return answer


# ============================================================
# ★ 安全版：Reset Password (Submit Token & New Password)
# ============================================================
class ResetPasswordRequest(BaseModel):
    email: str
    token: str
    new_password: str


@router.post("/reset-password")
def reset_password(data: ResetPasswordRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter_by(email=data.email.strip().lower()).first()
    if not user:
        raise HTTPException(status_code=400, detail="Invalid or missing token.")

    reset_record = db.query(PasswordResetToken).filter_by(
        user_id=user.id, token=data.token, used=False
    ).first()

    if not reset_record:
        raise HTTPException(status_code=400, detail="Invalid or missing token.")

    if reset_record.expires_at < datetime.utcnow():
        raise HTTPException(status_code=400, detail="Token has expired.")

    if len(data.new_password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")

    # 更新密码，标记 Token 已使用，清空锁定状态
    user.password_hash = hash_password(data.new_password)
    user.failed_attempts = 0
    user.status = "active"
    user.locked_until = None

    reset_record.used = True
    db.commit()
    log_event(db, user.id, "password_reset_success", True)
    return {"message": "Password has been reset successfully."}



# ============================================================
# ★ 新增：Admin 重置其他用户密码
# ============================================================
class AdminResetPasswordRequest(BaseModel):
    email: str

@router.post("/admin/reset-user-password")
def admin_reset_user_password(data: AdminResetPasswordRequest, admin: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    # 1. 找到目标用户
    target_user = db.query(User).filter_by(email=data.email.strip().lower()).first()
    if not target_user:
        raise HTTPException(status_code=404, detail="User not found.")

    # 2. 根据目标用户的角色决定默认密码
    roles = [r.name for r in target_user.roles]
    if "admin" in roles:
        default_pwd = "Admin123!"
    elif "teacher" in roles:
        default_pwd = "Teacher123!"
    else:
        default_pwd = "Student123!"

    # 3. 更新密码，并顺便解锁账号（如果之前被锁了）
    target_user.password_hash = hash_password(default_pwd)
    target_user.failed_attempts = 0
    target_user.status = "active"
    target_user.locked_until = None

    db.commit()
    log_event(db, admin.id, "admin_reset_user_password", True, f"target_email={target_user.email}")

    # 4. 把默认密码返回给前端展示
    return {
        "message": "Password reset successfully.",
        "target_email": target_user.email,
        "target_role": roles[0] if roles else "unknown",
        "default_password": default_pwd
    }