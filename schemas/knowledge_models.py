"""INNOPRO knowledge model — Pydantic v2 definitions (source of truth for T-04 backend).

Layers (see docs/knowledge-model.md):
  documents → chunks (evidence) → knowledge units (typed, cited) → entities/edges (ontology graph)
  → synthesis (insights, lessons, patterns, contradictions)

Principles enforced here:
  * Every extracted unit cites at least one source span (document, version, locator, verbatim quote).
    Synthesised units (insight/pattern) may instead cite >= 2 supporting units.
  * AI output always enters as status=candidate; publishing requires a named reviewer.
  * Statements never introduce numbers that are not present in the cited quote (checked by the
    extraction pipeline, see prompts/knowledge_extraction.md and tests).
"""
from __future__ import annotations

from datetime import date, datetime
from enum import Enum
from typing import Annotated, Literal, Optional, Union
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator

try:  # imported as a package (schemas.knowledge_models) or with schemas/ on sys.path
    from . import taxonomy  # type: ignore[import-not-found]
except ImportError:  # pragma: no cover
    import taxonomy  # type: ignore[no-redef]


# --------------------------------------------------------------------------- enums
class UnitType(str, Enum):
    fact = "fact"
    decision = "decision"
    constraint = "constraint"          # 条件 / 约束
    rule = "rule"
    insight = "insight"
    lesson = "lesson"                  # 经验教训
    risk = "risk"
    assumption = "assumption"
    open_question = "open_question"    # 待确认
    pattern = "pattern"                # 方法模式 / playbook


class Status(str, Enum):
    candidate = "candidate"      # produced by AI or a person, not yet reviewed
    reviewed = "reviewed"        # checked against sources, may still be internal-draft
    published = "published"      # usable by search, Q&A and the proposal assistant
    deprecated = "deprecated"    # superseded or expired; kept for history
    rejected = "rejected"        # reviewer decided it is wrong / not knowledge


class Visibility(str, Enum):
    internal = "internal"
    confidential = "confidential"   # client-identifying; never leaves the workspace
    public = "public"               # approved for website / proposals


class Origin(str, Enum):
    extracted = "extracted"         # pulled from one document
    synthesised = "synthesised"     # derived from other units
    manual = "manual"               # typed by a team member


# --------------------------------------------------------------------------- shared parts
class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", use_enum_values=True)


class Citation(Strict):
    document_id: str = Field(..., description="Stable document id (not a file path).")
    document_version: int = Field(1, ge=1)
    chunk_id: Optional[str] = None
    locator: str = Field(..., description="page / section / line range, e.g. 'L13' or 'p4 §3.2'.")
    quote: str = Field(..., min_length=8, max_length=400,
                       description="Verbatim evidence span from the source chunk.")


class Facets(Strict):
    """Controlled tags (schemas/taxonomy.py). Filtering only — never an access boundary."""
    industry: list[str] = []
    process: list[str] = []
    topic: list[str] = []

    @model_validator(mode="after")
    def _known_codes(self):
        for facet in taxonomy.FACETS:
            bad = taxonomy.unknown_codes(facet, getattr(self, facet))
            if bad:
                raise ValueError(f"unknown {facet} code(s): {bad}; add them to schemas/taxonomy.py first")
        return self


class Scope(Strict):
    space_code: str = Field(..., description="Exactly one knowledge space: COMPANY, LIBRARY or a client "
                                              "project code such as P-2026-001. Hard retrieval/access boundary.")
    project_ref: Optional[str] = None      # legacy free-text project label, e.g. 'case-w'
    client_ref: Optional[str] = None       # anonymised client code unless visibility=confidential
    industry: Optional[str] = None         # free-text description; use facets.industry for filtering
    process: Optional[str] = None          # free-text description; use facets.process for filtering
    facets: Facets = Facets()
    visibility: Visibility = Visibility.internal

    @model_validator(mode="after")
    def _space_rules(self):
        if not taxonomy.SPACE_CODE_RE.match(self.space_code):
            raise ValueError("space_code must be upper-case letters/digits/hyphens, e.g. COMPANY or P-2026-001")
        if self.space_code == taxonomy.LIBRARY:
            # The method library is shared by every project: only de-identified knowledge may live there.
            if self.client_ref is not None or self.visibility == Visibility.confidential.value:
                raise ValueError("LIBRARY units must be de-identified (no client_ref, not confidential); "
                                 "promote a copy instead of moving client knowledge")
        return self


class Validity(Strict):
    as_of: Optional[date] = None           # date the source describes
    valid_from: Optional[date] = None
    valid_to: Optional[date] = None

    @model_validator(mode="after")
    def _order(self):
        if self.valid_from and self.valid_to and self.valid_to < self.valid_from:
            raise ValueError("valid_to before valid_from")
        return self


class EntityMention(Strict):
    entity_type: str                       # one of ontology.ENTITY_TYPES
    name: str
    entity_id: Optional[str] = None        # filled after entity resolution
    role: Optional[str] = None             # e.g. 'subject', 'system', 'client'


class Review(Strict):
    reviewer: str
    reviewed_at: datetime
    note: Optional[str] = None


# --------------------------------------------------------------------------- type attributes
class FactAttrs(Strict):
    subject: str
    predicate: str
    object: str


class DecisionAttrs(Strict):
    decision: str
    rationale: Optional[str] = None
    decided_by_role: Optional[str] = None
    alternatives_rejected: list[str] = []


class ConstraintAttrs(Strict):
    condition: str
    consequence: str
    kind: Literal["technical", "commercial", "legal", "data", "organisational"] = "technical"


class RuleAttrs(Strict):
    when: str
    then: str
    kind: Literal["normative", "calculation", "approval", "security", "data"] = "normative"
    exceptions: list[str] = []


class InsightAttrs(Strict):
    observation: str
    implication: str
    generality: Literal["single_case", "cross_case"] = "single_case"


class LessonAttrs(Strict):
    situation: str
    outcome: Literal["positive", "negative", "mixed"]
    recommendation: str


class RiskAttrs(Strict):
    risk: str
    likelihood: Literal["low", "medium", "high", "unknown"] = "unknown"
    impact: Literal["low", "medium", "high", "unknown"] = "unknown"
    mitigation: Optional[str] = None


class AssumptionAttrs(Strict):
    assumption: str
    validate_by: Optional[str] = None


class OpenQuestionAttrs(Strict):
    question: str
    owner_role: Optional[str] = None
    blocking: bool = False


class PatternAttrs(Strict):
    name: str
    problem: str
    solution: str
    when_to_use: str
    when_not_to_use: Optional[str] = None
    steps: list[str] = []


# --------------------------------------------------------------------------- unit base
class _UnitBase(Strict):
    id: UUID = Field(default_factory=uuid4)
    statement: str = Field(..., min_length=10, max_length=600,
                           description="One self-contained sentence a colleague can read without the source.")
    language: Literal["en", "zh"] = "en"
    confidence: float = Field(..., ge=0.0, le=1.0)
    origin: Origin = Origin.extracted
    status: Status = Status.candidate
    citations: list[Citation] = []
    supporting_unit_ids: list[UUID] = []
    supersedes: list[UUID] = []
    scope: Scope
    promoted_from: Optional[UUID] = Field(None, description="Source unit when this is a de-identified copy promoted into LIBRARY.")
    validity: Validity = Validity()
    entities: list[EntityMention] = []
    tags: list[str] = []
    extracted_by: Optional[str] = Field(None, description="model/prompt version or person")
    review: Optional[Review] = None

    @model_validator(mode="after")
    def _evidence_and_lifecycle(self):
        if self.origin == Origin.synthesised.value:
            if len(self.citations) == 0 and len(self.supporting_unit_ids) < 2:
                raise ValueError("synthesised unit needs citations or >= 2 supporting units")
        elif len(self.citations) == 0:
            raise ValueError("extracted/manual unit needs at least one citation")
        if self.status in (Status.reviewed.value, Status.published.value, Status.rejected.value) and self.review is None:
            raise ValueError(f"status '{self.status}' requires a named reviewer")
        if self.origin == Origin.extracted.value and self.status == Status.published.value and self.confidence < 0.5:
            raise ValueError("low-confidence extraction cannot be published without editing")
        return self


class FactUnit(_UnitBase):
    type: Literal["fact"] = "fact"
    attributes: FactAttrs


class DecisionUnit(_UnitBase):
    type: Literal["decision"] = "decision"
    attributes: DecisionAttrs


class ConstraintUnit(_UnitBase):
    type: Literal["constraint"] = "constraint"
    attributes: ConstraintAttrs


class RuleUnit(_UnitBase):
    type: Literal["rule"] = "rule"
    attributes: RuleAttrs


class InsightUnit(_UnitBase):
    type: Literal["insight"] = "insight"
    attributes: InsightAttrs


class LessonUnit(_UnitBase):
    type: Literal["lesson"] = "lesson"
    attributes: LessonAttrs


class RiskUnit(_UnitBase):
    type: Literal["risk"] = "risk"
    attributes: RiskAttrs


class AssumptionUnit(_UnitBase):
    type: Literal["assumption"] = "assumption"
    attributes: AssumptionAttrs


class OpenQuestionUnit(_UnitBase):
    type: Literal["open_question"] = "open_question"
    attributes: OpenQuestionAttrs


class PatternUnit(_UnitBase):
    type: Literal["pattern"] = "pattern"
    attributes: PatternAttrs


KnowledgeUnit = Annotated[
    Union[FactUnit, DecisionUnit, ConstraintUnit, RuleUnit, InsightUnit, LessonUnit,
          RiskUnit, AssumptionUnit, OpenQuestionUnit, PatternUnit],
    Field(discriminator="type"),
]


class ExtractionResult(Strict):
    """What the extraction model must return for one chunk or document."""
    document_id: str
    document_version: int = 1
    units: list[KnowledgeUnit]
    skipped_reason: Optional[str] = None
