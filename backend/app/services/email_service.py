"""SMTP email notification service for CHHAYA collaboration requests."""

from __future__ import annotations

import logging
import re
import smtplib
from dataclasses import dataclass
from email.message import EmailMessage

from app.config import get_settings

logger = logging.getLogger(__name__)

_EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")


def extract_valid_email(raw_email: str | None) -> str | None:
    """Return the first syntactically valid email from a raw directory string, or None."""
    if not raw_email:
        return None
    for candidate in re.split(r"[/,;|\s]+", raw_email.strip()):
        cleaned = candidate.strip()
        if _EMAIL_RE.match(cleaned):
            return cleaned
    return None


@dataclass(frozen=True)
class EmailDeliveryResult:
    status: str  # sent | failed | no_recipient_email | smtp_not_configured
    recipient: str | None = None
    error: str | None = None


def send_collaboration_email(
    *,
    organisation_name: str,
    organisation_email: str | None,
    project_name: str,
    project_location: str,
    activity_type: str,
    user_name: str,
    user_email: str,
    contact_number: str | None,
    message: str,
    request_id: str,
) -> EmailDeliveryResult:
    """Send a collaboration request email via configured SMTP.

    Never raises: returns a structured EmailDeliveryResult so the database record
    remains intact and the API can report exact delivery status honestly.
    """
    recipient = extract_valid_email(organisation_email)
    if not recipient:
        return EmailDeliveryResult(
            status="no_recipient_email",
            recipient=None,
            error="No valid published email address is available for this organisation.",
        )

    settings = get_settings()
    if not settings.smtp_host.strip() or not (settings.smtp_from_email.strip() or settings.smtp_username.strip()):
        return EmailDeliveryResult(
            status="smtp_not_configured",
            recipient=recipient,
            error="SMTP server is not configured in backend environment variables (SMTP_HOST / SMTP_FROM_EMAIL).",
        )

    sender_email = settings.smtp_from_email.strip() or settings.smtp_username.strip()
    sender_header = f"{settings.smtp_from_name} <{sender_email}>" if settings.smtp_from_name else sender_email

    msg = EmailMessage()
    msg["Subject"] = f"[{project_name}] Environmental Collaboration Request — {project_location}"
    msg["From"] = sender_header
    msg["To"] = recipient
    msg["Reply-To"] = user_email

    phone_line = f"Phone: {contact_number}\n" if contact_number else ""
    body = (
        f"Dear {organisation_name} Team,\n\n"
        f"You are receiving a new collaboration request submitted through {project_name} "
        f"(Climate & Habitat Health Analytics for Urban Adaptation), a data-driven urban heat "
        f"and green infrastructure planning platform.\n\n"
        f"--- Collaboration Details (Ref: {request_id}) ---\n"
        f"Organisation: {organisation_name}\n"
        f"Project: {project_name}\n"
        f"Proposed Project Location: {project_location}\n"
        f"Activity Type: {activity_type}\n\n"
        f"--- Initiator Contact Details ---\n"
        f"Name: {user_name}\n"
        f"Email: {user_email}\n"
        f"{phone_line}\n"
        f"--- Message ---\n"
        f"{message}\n\n"
        f"---\n"
        f"Please reply directly to {user_email} to coordinate or confirm next steps.\n"
    )
    msg.set_content(body)

    try:
        timeout = float(settings.smtp_timeout_seconds or 15.0)
        if settings.smtp_use_ssl:
            with smtplib.SMTP_SSL(settings.smtp_host.strip(), int(settings.smtp_port), timeout=timeout) as server:
                if settings.smtp_username and settings.smtp_password:
                    server.login(settings.smtp_username, settings.smtp_password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(settings.smtp_host.strip(), int(settings.smtp_port), timeout=timeout) as server:
                server.ehlo()
                if settings.smtp_use_tls:
                    server.starttls()
                    server.ehlo()
                if settings.smtp_username and settings.smtp_password:
                    server.login(settings.smtp_username, settings.smtp_password)
                server.send_message(msg)

        logger.info("Collaboration email sent for request %s to %s", request_id, recipient)
        return EmailDeliveryResult(status="sent", recipient=recipient, error=None)
    except Exception as exc:
        logger.warning("SMTP delivery failed for request %s (%s): %s", request_id, recipient, exc)
        return EmailDeliveryResult(
            status="failed",
            recipient=recipient,
            error=str(exc),
        )
