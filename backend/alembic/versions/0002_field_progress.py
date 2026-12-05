"""Add field_projects, field_zones, field_updates, and survival_checks tables.

Revision ID: 0002_field_progress
Revises: 0001_organisations
Create Date: 2026-12-05
"""

from alembic import op
import sqlalchemy as sa


revision = "0002_field_progress"
down_revision = "0001_organisations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "field_projects",
        sa.Column("project_id", sa.String(length=64), primary_key=True),
        sa.Column(
            "organisation_id",
            sa.String(length=64),
            sa.ForeignKey("organisations.organisation_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "collaboration_request_id",
            sa.String(length=64),
            sa.ForeignKey("collaboration_requests.request_id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("project_name", sa.String(length=160), nullable=False),
        sa.Column("location", sa.String(length=256), nullable=False),
        sa.Column("assigned_area_ha", sa.Float(), nullable=False),
        sa.Column("target_trees", sa.Integer(), nullable=False),
        sa.Column("start_date", sa.String(length=32), nullable=False),
        sa.Column("expected_completion_date", sa.String(length=32), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("submission_token_hash", sa.String(length=128), nullable=True),
        sa.Column("token_revoked", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_field_projects_organisation_id", "field_projects", ["organisation_id"])
    op.create_index("ix_field_projects_collaboration_request_id", "field_projects", ["collaboration_request_id"])
    op.create_index("ix_field_projects_submission_token_hash", "field_projects", ["submission_token_hash"])

    op.create_table(
        "field_zones",
        sa.Column("zone_id", sa.String(length=64), primary_key=True),
        sa.Column(
            "project_id",
            sa.String(length=64),
            sa.ForeignKey("field_projects.project_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("zone_name", sa.String(length=160), nullable=False),
        sa.Column("assigned_area_ha", sa.Float(), nullable=False),
        sa.Column("target_trees", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_field_zones_project_id", "field_zones", ["project_id"])

    op.create_table(
        "field_updates",
        sa.Column("update_id", sa.String(length=64), primary_key=True),
        sa.Column(
            "project_id",
            sa.String(length=64),
            sa.ForeignKey("field_projects.project_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "zone_id",
            sa.String(length=64),
            sa.ForeignKey("field_zones.zone_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("trees_planted", sa.Integer(), nullable=False),
        sa.Column("plantation_date", sa.String(length=32), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("photograph_path", sa.String(length=512), nullable=True),
        sa.Column("review_status", sa.String(length=32), nullable=False, server_default="Submitted"),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_field_updates_project_id", "field_updates", ["project_id"])
    op.create_index("ix_field_updates_zone_id", "field_updates", ["zone_id"])
    op.create_index("ix_field_updates_review_status", "field_updates", ["review_status"])

    op.create_table(
        "survival_checks",
        sa.Column("check_id", sa.String(length=64), primary_key=True),
        sa.Column(
            "project_id",
            sa.String(length=64),
            sa.ForeignKey("field_projects.project_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "zone_id",
            sa.String(length=64),
            sa.ForeignKey("field_zones.zone_id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("original_trees_planted", sa.Integer(), nullable=False),
        sa.Column("surviving_trees", sa.Integer(), nullable=False),
        sa.Column("survival_pct", sa.Float(), nullable=False),
        sa.Column("follow_up_date", sa.String(length=32), nullable=False),
        sa.Column("photograph_path", sa.String(length=512), nullable=True),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_survival_checks_project_id", "survival_checks", ["project_id"])
    op.create_index("ix_survival_checks_zone_id", "survival_checks", ["zone_id"])


def downgrade() -> None:
    op.drop_index("ix_survival_checks_zone_id", table_name="survival_checks")
    op.drop_index("ix_survival_checks_project_id", table_name="survival_checks")
    op.drop_table("survival_checks")
    op.drop_index("ix_field_updates_review_status", table_name="field_updates")
    op.drop_index("ix_field_updates_zone_id", table_name="field_updates")
    op.drop_index("ix_field_updates_project_id", table_name="field_updates")
    op.drop_table("field_updates")
    op.drop_index("ix_field_zones_project_id", table_name="field_zones")
    op.drop_table("field_zones")
    op.drop_index("ix_field_projects_submission_token_hash", table_name="field_projects")
    op.drop_index("ix_field_projects_collaboration_request_id", table_name="field_projects")
    op.drop_index("ix_field_projects_organisation_id", table_name="field_projects")
    op.drop_table("field_projects")
