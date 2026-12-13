"""Sends e-mail over SMTP. Settings come from the environment (.env is loaded by config.py)."""
import logging
import os
import smtplib
import ssl
from email.message import EmailMessage

logger = logging.getLogger(__name__)


def smtp_configured() -> bool:
    return all(os.environ.get(name) for name in ("SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD"))


def app_base_url() -> str:
    # Taken from configuration, never from the request's Host header, which a caller can forge.
    return os.environ.get("APP_BASE_URL", "http://127.0.0.1:8000").rstrip("/")


def send_email(to: str, subject: str, body: str) -> None:
    host = os.environ["SMTP_HOST"]
    port = int(os.environ.get("SMTP_PORT") or 587)
    user = os.environ["SMTP_USER"]

    message = EmailMessage()
    message["From"] = os.environ.get("SMTP_FROM") or user
    message["To"] = to
    message["Subject"] = subject
    message.set_content(body)

    context = ssl.create_default_context()
    if port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=15, context=context) as smtp:
            smtp.login(user, os.environ["SMTP_PASSWORD"])
            smtp.send_message(message)
    else:
        with smtplib.SMTP(host, port, timeout=15) as smtp:
            smtp.starttls(context=context)
            smtp.login(user, os.environ["SMTP_PASSWORD"])
            smtp.send_message(message)


def send_password_reset(to: str, link: str) -> None:
    """Runs after the response is sent, so a failure is logged instead of raised."""
    try:
        send_email(
            to,
            "UniSchedule AI: password reset",
            "Someone asked to reset the password of your UniSchedule AI account.\n\n"
            f"Open this link within 15 minutes to set a new password:\n{link}\n\n"
            "If it was not you, ignore this message. Your password stays the same.",
        )
    except Exception:
        logger.exception("Could not send the password reset e-mail")
