from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from db.database import get_db
from db.models import AuditLog, User
from routes.core.auth import get_current_user, require_role

router = APIRouter(prefix="/audit", tags=["audit"])


@router.get("/logs")
def get_audit_logs(admin: User = Depends(require_role("admin")), db: Session = Depends(get_db)):
    # 获取最近的 500 条日志
    logs = db.query(AuditLog).order_by(AuditLog.created_at.desc()).limit(500).all()

    result = []
    for log in logs:
        user = db.query(User).filter_by(id=log.user_id).first() if log.user_id else None
        result.append({
            "id": log.id,
            "created_at": log.created_at.strftime("%Y-%m-%d %H:%M:%S"),
            "user_email": user.email if user else "System/Anonymous",
            "user_name": user.full_name if user else "-",
            "event": log.event,
            "success": log.success,
            "detail": log.detail,
        })
    return result


@router.api_route("/logs/{log_id}", methods=["PUT", "PATCH", "DELETE"])
def reject_audit_change(log_id: int, user: User = Depends(get_current_user)):
    raise HTTPException(status_code=403, detail="Audit entries are read-only.")
