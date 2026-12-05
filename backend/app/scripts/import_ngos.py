"""Reusable importer for official NGO directory PDFs / JSON into CHHAYA's database.

Usage:
    python -m app.scripts.import_ngos
    python -m app.scripts.import_ngos --pdf data/ngos/ngo_directory_2025.pdf
    python -m app.scripts.import_ngos --json data/ngos/extra_ngos.json
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

from app.db.models import Organisation
from app.db.session import Base, SessionLocal, engine

BMC_2025_SOURCE_URL = (
    "https://www.mcgm.gov.in/irj/go/km/docs/documents/HomePage%20Data/NGO%20Directory%202025%20.pdf"
)
BMC_2025_VERIFIED_LABEL = "2025 (BMC NGO Directory 2025)"
DEFAULT_PDF_PATH = Path(__file__).resolve().parents[2] / "data" / "ngos" / "ngo_directory_2025.pdf"
DEFAULT_JSON_PATH = Path(__file__).resolve().parents[2] / "data" / "ngos" / "bmc_ngo_directory_2025.json"

_EMPTY_VALUES = {"", "-", "--", "na", "n/a", "nil", "none", "not available", "not specified", "null"}

_CATEGORY_KEYWORDS: list[tuple[str, tuple[str, ...]]] = [
    (
        "Environment",
        (
            "environment",
            "tree",
            "green",
            "ecology",
            "plantation",
            "climate",
            "nature",
            "forest",
            "conservation",
            "swachh",
            "waste",
            "pollution",
            "water conservation",
            "gardening",
        ),
    ),
    (
        "Education",
        (
            "education",
            "school",
            "literacy",
            "skill",
            "training",
            "vocational",
            "library",
            "student",
            "shikshan",
            "vidya",
            "academic",
            "scholarship",
        ),
    ),
    (
        "Healthcare",
        (
            "health",
            "medical",
            "hospital",
            "clinic",
            "blood",
            "eye",
            "cancer",
            "nutrition",
            "hygiene",
            "sanitation",
            "mental",
            "rehab",
            "disability",
            "handicap",
            "divyang",
            "patient",
            "palliative",
        ),
    ),
    (
        "Women Empowerment",
        ("women", "mahila", "girl", "widow", "self help", "self-help", "shg", "livelihood", "stree"),
    ),
    (
        "Child Welfare",
        ("child", "orphan", "balwadi", "youth", "balak", "juvenile", "anganwadi", "baal"),
    ),
    (
        "Community Development",
        ("community", "civic", "slum", "rural", "urban", "housing", "disaster", "awareness", "empowerment"),
    ),
    (
        "Social Welfare",
        (
            "social",
            "senior citizen",
            "old age",
            "elderly",
            "poverty",
            "relief",
            "welfare",
            "cultural",
            "art",
            "heritage",
            "sports",
            "legal",
            "human rights",
            "animal",
        ),
    ),
]

_SUBURBAN_KEYWORDS = (
    "bandra",
    "khar",
    "santacruz",
    "vile parle",
    "andheri",
    "jogeshwari",
    "goregaon",
    "malad",
    "kandivali",
    "borivali",
    "dahisar",
    "kurla",
    "chembur",
    "govandi",
    "mankhurd",
    "ghatkopar",
    "vidyavihar",
    "vikhroli",
    "kanjurmarg",
    "bhandup",
    "mulund",
    "powai",
    "saki naka",
    "mira road",
    "aarey",
    "trombay",
    "deonar",
    "tilak nagar",
    "chunabhatti",
    "marol",
    "versova",
    "oshiwara",
    "kalina",
    "vakola",
)

_CITY_KEYWORDS = (
    "colaba",
    "nariman point",
    "fort",
    "churchgate",
    "marine lines",
    "kalbadevi",
    "girgaon",
    "grant road",
    "tardeo",
    "malabar hill",
    "byculla",
    "mazgaon",
    "parel",
    "lalbaug",
    "kalachowki",
    "worli",
    "prabhadevi",
    "dadar",
    "matunga",
    "sion",
    "wadala",
    "dharavi",
    "mahim",
    "chinchpokli",
    "lower parel",
    "sewri",
    "dongri",
    "bhuleshwar",
    "cuffe parade",
)


def _clean_text(val: Any, multiline_sep: str = " ") -> str | None:
    if val is None:
        return None
    lines = [re.sub(r"\s+", " ", line).strip() for line in str(val).splitlines()]
    joined = multiline_sep.join(line for line in lines if line)
    joined = re.sub(r"\s+", " ", joined).strip(" ,;")
    if joined.lower() in _EMPTY_VALUES:
        return None
    return joined


def _clean_email(val: Any) -> str | None:
    if val is None:
        return None
    # PDF wraps long emails across lines; join without inserting spaces
    parts = [line.strip() for line in str(val).splitlines() if line.strip()]
    joined = "".join(parts)
    joined = re.sub(r"\s+", "", joined).strip(" ,;")
    if joined.lower() in _EMPTY_VALUES:
        return None
    # Restore spacing around slash-separated multiple email entries
    joined = re.sub(r"\s*/\s*", " / ", joined)
    return joined


def _extract_website(text: str | None) -> str | None:
    if not text:
        return None
    m = re.search(r"(https?://[^\s,;]+|www\.[^\s,;]+)", text, re.IGNORECASE)
    if not m:
        return None
    url = m.group(1).rstrip(".")
    if url.lower().startswith("www."):
        url = f"https://{url}"
    return url


def _infer_org_type(name: str, bmc_assoc: str | None, ward_dept: str | None) -> str:
    low = name.lower()
    if any(k in low for k in ("trust", "foundation", "charitable")):
        return "Trust / Foundation"
    if any(k in low for k in ("corporate", "csr", "pvt", "ltd", "limited", "enterprise")):
        return "Corporate / CSR"
    if any(k in low for k in ("sangh", "mandal", "samiti", "association", "society", "club", "welfare", "sanstha")):
        return "Community Group / Society"
    return "NGO"


def _infer_district(address: str | None, ward_dept: str | None) -> str | None:
    combined = f"{address or ''} {ward_dept or ''}".lower()
    if not combined.strip():
        return None
    if "navi mumbai" in combined or "vashi" in combined or "nerul" in combined or "belapur" in combined:
        return "Navi Mumbai"
    if any(k in combined for k in ("thane", "dombivli", "kalyan", "ulhasnagar", "bhayandar", "bhiwandi")):
        return "Thane"
    if any(k in combined for k in _SUBURBAN_KEYWORDS):
        return "Mumbai Suburban"
    if any(k in combined for k in _CITY_KEYWORDS):
        return "Mumbai City"
    # Check ward codes like "H/E", "K/W", "F South", "G North"
    if re.search(r"\b(h|k|l|m|n|p|r|s|t)\s*(east|west|north|south|central|/e|/w|/n|/s)?\s*ward\b", combined):
        return "Mumbai Suburban"
    if re.search(r"\b(a|b|c|d|e|f|g)\s*(east|west|north|south|/n|/s)?\s*ward\b", combined):
        return "Mumbai City"
    if "mumbai" in combined:
        return "Mumbai"
    return None


def _derive_work_categories(work_area: str | None) -> list[str]:
    if not work_area:
        return []
    low = work_area.lower()
    cats: list[str] = []
    for label, keywords in _CATEGORY_KEYWORDS:
        if any(kw in low for kw in keywords):
            cats.append(label)
    if not cats:
        cats.append("Other")
    return cats


def extract_ngos_from_pdf(
    pdf_path: Path = DEFAULT_PDF_PATH,
    source_url: str = BMC_2025_SOURCE_URL,
    last_verified: str = BMC_2025_VERIFIED_LABEL,
) -> list[dict[str, Any]]:
    """Extract structured NGO records from the official BMC NGO Directory PDF."""
    import pdfplumber

    records: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    with pdfplumber.open(str(pdf_path)) as pdf:
        for page_idx, page in enumerate(pdf.pages, start=1):
            for table in page.extract_tables() or []:
                for row in table:
                    if not row or len(row) < 8:
                        continue
                    sr_raw = (row[0] or "").strip()
                    if not sr_raw.isdigit():
                        continue

                    sr_no = int(sr_raw)
                    name = _clean_text(row[1])
                    if not name:
                        continue

                    chairman = _clean_text(row[2]) if len(row) > 2 else None
                    contact_person = _clean_text(row[3]) if len(row) > 3 else None
                    address = _clean_text(row[4], multiline_sep=", ") if len(row) > 4 else None
                    phone = _clean_text(row[5], multiline_sep=" ") if len(row) > 5 else None
                    email = _clean_email(row[6]) if len(row) > 6 else None
                    work_area = _clean_text(row[7], multiline_sep="; ") if len(row) > 7 else None
                    bmc_assoc = _clean_text(row[8]) if len(row) > 8 else None
                    ward_dept = _clean_text(row[11]) if len(row) > 11 else None

                    org_id = f"bmc-2025-{sr_no:04d}"
                    while org_id in seen_ids:
                        org_id = f"{org_id}-dup"
                    seen_ids.add(org_id)

                    records.append(
                        {
                            "organisation_id": org_id,
                            "organisation_name": name,
                            "organisation_type": _infer_org_type(name, bmc_assoc, ward_dept),
                            "chairman_or_ceo": chairman,
                            "contact_person": contact_person,
                            "address": address,
                            "district": _infer_district(address, ward_dept),
                            "phone": phone,
                            "email": email,
                            "website": _extract_website(address) or _extract_website(work_area),
                            "work_area": work_area,
                            "work_categories": _derive_work_categories(work_area),
                            "bmc_association": bmc_assoc,
                            "ward_department": ward_dept,
                            "source_url": source_url,
                            "source_page": page_idx,
                            "last_verified": last_verified,
                        }
                    )

    return records


def upsert_organisations(records: list[dict[str, Any]]) -> int:
    """Insert or update organisation records idempotently in the configured database."""
    Base.metadata.create_all(bind=engine)
    count = 0
    with SessionLocal() as db:
        for rec in records:
            existing = db.get(Organisation, rec["organisation_id"])
            if existing:
                for k, v in rec.items():
                    if k != "organisation_id":
                        setattr(existing, k, v)
            else:
                db.add(Organisation(**rec))
            count += 1
        db.commit()
    return count


def ensure_organisations_seeded() -> int:
    """Seed organisations table from cached JSON (or PDF) if currently empty."""
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        existing_count = db.query(Organisation).count()
        if existing_count > 0:
            return existing_count

    records: list[dict[str, Any]] = []
    if DEFAULT_JSON_PATH.exists():
        records = json.loads(DEFAULT_JSON_PATH.read_text(encoding="utf-8"))
    elif DEFAULT_PDF_PATH.exists():
        records = extract_ngos_from_pdf(DEFAULT_PDF_PATH)
        DEFAULT_JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
        DEFAULT_JSON_PATH.write_text(json.dumps(records, indent=2, ensure_ascii=False), encoding="utf-8")

    if records:
        return upsert_organisations(records)
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(description="Import NGO directory records into CHHAYA database.")
    parser.add_argument("--pdf", type=Path, default=DEFAULT_PDF_PATH, help="Path to NGO Directory PDF")
    parser.add_argument("--json", type=Path, default=None, help="Optional pre-parsed JSON file of NGO records")
    parser.add_argument("--save-json", type=Path, default=DEFAULT_JSON_PATH, help="Where to save extracted JSON snapshot")
    args = parser.parse_args()

    if args.json:
        records = json.loads(args.json.read_text(encoding="utf-8"))
    else:
        records = extract_ngos_from_pdf(args.pdf)
        if args.save_json:
            args.save_json.parent.mkdir(parents=True, exist_ok=True)
            args.save_json.write_text(json.dumps(records, indent=2, ensure_ascii=False), encoding="utf-8")

    imported = upsert_organisations(records)
    print(f"Imported/updated {imported} organisation records.")


if __name__ == "__main__":
    main()
