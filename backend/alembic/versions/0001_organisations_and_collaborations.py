"""Add organisations and collaboration_requests tables.

Revision ID: 0001_organisations
Revises:
Create Date: 2026-12-05
"""

from alembic import op
import sqlalchemy as sa


revision = "0001_organisations"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "organisations",
        sa.Column("organisation_id", sa.String(length=64), primary_key=True),
        sa.Column("organisation_name", sa.String(length=256), nullable=False),
        sa.Column("organisation_type", sa.String(length=64), nullable=False, server_default="NGO"),
        sa.Column("chairman_or_ceo", sa.String(length=256), nullable=True),
        sa.Column("contact_person", sa.String(length=256), nullable=True),
        sa.Column("address", sa.Text(), nullable=True),
        sa.Column("district", sa.String(length=128), nullable=True),
        sa.Column("phone", sa.String(length=128), nullable=True),
        sa.Column("email", sa.String(length=256), nullable=True),
        sa.Column("website", sa.String(length=512), nullable=True),
        sa.Column("work_area", sa.Text(), nullable=True),
        sa.Column("work_categories", sa.JSON(), nullable=False),
        sa.Column("bmc_association", sa.String(length=64), nullable=True),
        sa.Column("ward_department", sa.String(length=128), nullable=True),
        sa.Column("source_url", sa.String(length=512), nullable=False),
        sa.Column("source_page", sa.Integer(), nullable=True),
        sa.Column("last_verified", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_organisations_organisation_name", "organisations", ["organisation_name"])
    op.create_index("ix_organisations_organisation_type", "organisations", ["organisation_type"])
    op.create_index("ix_organisations_district", "organisations", ["district"])

    op.create_table(
        "collaboration_requests",
        sa.Column("request_id", sa.String(length=64), primary_key=True),
        sa.Column(
            "organisation_id",
            sa.String(length=64),
            sa.ForeignKey("organisations.organisation_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("project_name", sa.String(length=128), nullable=False, server_default="CHHAYA"),
        sa.Column("project_location", sa.String(length=256), nullable=False),
        sa.Column("activity_type", sa.String(length=64), nullable=False),
        sa.Column("user_name", sa.String(length=128), nullable=False),
        sa.Column("user_email", sa.String(length=256), nullable=False),
        sa.Column("contact_number", sa.String(length=64), nullable=True),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("request_status", sa.String(length=32), nullable=False, server_default="Pending"),
        sa.Column("email_status", sa.String(length=64), nullable=False, server_default="not_sent"),
        sa.Column("email_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_collaboration_requests_organisation_id", "collaboration_requests", ["organisation_id"])


def downgrade() -> None:
    op.drop_index("ix_collaboration_requests_organisation_id", table_name="collaboration_requests")
    op.drop_table("collaboration_requests")
    op.drop_index("ix_organisations_district", table_name="organisations")
    op.drop_index("ix_organisations_organisation_type", table_name="organisations")
    op.drop_index("ix_organisations_organisation_name", table_name="organisations")
    op.drop_table("organisations")
