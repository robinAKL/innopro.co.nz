"""Knowledge spaces and the controlled tagging vocabulary (source of truth; mirrored by
db/migrations/002_spaces_taxonomy.sql and checked by tests/test_schemas.py).

Two independent axes (see docs/knowledge-model.md §9):
  * Space  — exactly one per document / unit, a hard access + retrieval boundary.
             COMPANY and LIBRARY are shared by every project; each client project is its own space.
  * Facets — many-to-many tags from a controlled vocabulary (industry / process / topic),
             used for filtering, never for access control.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable, Literal

SpaceKind = Literal["company", "library", "client"]
SpaceStatus = Literal["active", "archived"]

COMPANY = "COMPANY"   # INNOPRO internal: policies, pricing, templates, expense rules
LIBRARY = "LIBRARY"   # de-identified, reusable methods / lessons / patterns
SHARED_SPACES = (COMPANY, LIBRARY)

SPACE_CODE_RE = re.compile(r"^[A-Z0-9][A-Z0-9-]{1,39}$")   # e.g. P-2026-001, CLIENT-W


@dataclass(frozen=True)
class Space:
    code: str
    kind: SpaceKind
    status: SpaceStatus = "active"


def searchable_space_codes(current: Space, spaces: Iterable[Space], include_library: bool = True) -> list[str]:
    """Retrieval scope for a question asked inside `current`.

    Mirrors kb.searchable_spaces() in SQL:
      current space + COMPANY (+ LIBRARY when asked); never another client's space; never archived spaces.
    """
    allowed = {current.code, COMPANY} | ({LIBRARY} if include_library else set())
    return sorted(s.code for s in spaces if s.code in allowed and s.status == "active")


# (facet, code) -> (English label, Chinese label).  Keep codes stable; labels may change.
VOCABULARY: dict[str, dict[str, tuple[str, str]]] = {
    "industry": {
        "construction":           ("Construction & trades", "建筑与工程"),
        "property_management":    ("Property & body corporate", "物业与业主委员会"),
        "professional_services":  ("Professional services", "专业服务"),
        "finance_lending":        ("Finance & lending", "金融与贷款"),
        "health_aged_care":       ("Health & aged care", "医疗与养老"),
        "retail_ecommerce":       ("Retail & e-commerce", "零售与电商"),
        "wholesale_distribution": ("Wholesale & distribution", "批发与分销"),
        "manufacturing":          ("Manufacturing", "制造业"),
        "hospitality_tourism":    ("Hospitality & tourism", "餐饮与旅游"),
        "primary_industries":     ("Primary industries", "农业与初级产业"),
        "education":              ("Education", "教育"),
        "nonprofit_community":    ("Non-profit & community", "非营利与社区"),
    },
    "process": {
        "lead_to_sale":           ("Lead to sale", "获客与销售"),
        "quote_to_order":         ("Quote to order", "报价到下单"),
        "order_fulfilment":       ("Order fulfilment", "订单履约"),
        "procure_to_pay":         ("Procure to pay", "采购到付款"),
        "invoice_to_cash":        ("Invoice to cash", "开票到收款"),
        "expense_reimbursement":  ("Expenses & reimbursement", "费用与报销"),
        "payroll_hr":             ("Payroll & HR", "薪资与人事"),
        "compliance_reporting":   ("Compliance & reporting", "合规与申报"),
        "customer_service":       ("Customer service", "客户服务"),
        "project_delivery":       ("Project delivery", "项目交付"),
        "document_processing":    ("Document processing", "单据与文档处理"),
        "management_reporting":   ("Management reporting", "经营报表"),
    },
    "topic": {
        "ai_automation":          ("AI & automation", "AI 与自动化"),
        "systems_integration":    ("Systems integration", "系统集成"),
        "data_quality":           ("Data quality", "数据质量"),
        "security_privacy":       ("Security & privacy", "安全与隐私"),
        "pricing_commercial":     ("Pricing & commercial", "定价与商务"),
        "change_adoption":        ("Change & adoption", "变革与推广"),
        "tax_gst":                ("Tax & GST", "税务与 GST"),
        "governance":             ("Governance & approvals", "治理与审批"),
    },
}

FACETS = tuple(VOCABULARY)


def unknown_codes(facet: str, codes: Iterable[str]) -> list[str]:
    known = VOCABULARY[facet]
    return [c for c in codes if c not in known]
