# INNOPRO Knowledge Model (T-05)

This document defines what the knowledge base stores, how knowledge is extracted, reviewed and synthesised, and how the `/admin` workspace presents it. The T-04 backend implements it as-is.

| Artefact | Path |
|---|---|
| Pydantic models (source of truth) | `schemas/knowledge_models.py`, `schemas/ontology.py`, `schemas/expense_models.py` |
| Exported JSON Schemas | `schemas/json/*.json` (regenerate with `tools/verify_knowledge.py --export-schemas schemas/json`) |
| PostgreSQL DDL sketch | `db/knowledge_schema.sql` |
| Prompts | `prompts/knowledge_extraction.md` (`kx-v1`) |
| Worked example | `docs/examples/knowledge-units.case-w-k.json` |
| Validator / tests | `tools/verify_knowledge.py`, `tests/test_schemas.py` |
| UX wireframe | `docs/wireframes/knowledge-ux.html` (+ `.png`) |

## 1. Why a knowledge model, not just document search
Plain RAG finds paragraphs. INNOPRO needs reusable experience: what we decided and why, which constraints shaped a solution, which rules we followed, what went wrong, and which patterns can be reused in the next proposal. So knowledge is stored in **typed, cited units** linked to an **ontology graph**. Search over raw chunks remains the fallback.

## 2. Five layers
1. **Source**: `documents` and `document_versions`. Original files live in a private Blob container. Each version is hashed; an identical file is never processed twice.
2. **Evidence**: `chunks`. Each chunk keeps a locator (page, section or line range) and has both a full-text index (`tsvector`) and a `pgvector` embedding.
3. **Knowledge units**: `knowledge_units` + `unit_citations`. Each unit is one typed statement with verbatim evidence.
4. **Ontology graph**: `entities` + `edges`. Domain and range for each relation are enforced in code (`ontology.check_edge`).
5. **Synthesis**: insights, patterns, lessons and `conflicts`, produced by scheduled jobs.

## 3. Knowledge-unit types
| Type | 中文 | Required attributes | Typical source phrase |
|---|---|---|---|
| fact | 事实 | subject, predicate, object | "X is generated from Y" |
| decision | 决策 | decision (+ rationale, decided_by_role, alternatives_rejected) | "we decided / chose / will" |
| constraint | 条件/约束 | condition, consequence, kind | "cannot", "no API", "must not" |
| rule | 规则 | when, then, kind (normative / calculation / approval / security / data), exceptions | "if… then", "blocks", "requires" |
| insight | 洞察 | observation, implication, generality | synthesis only |
| lesson | 经验教训 | situation, outcome, recommendation | only when an outcome is stated |
| risk | 风险 | risk, likelihood, impact, mitigation | "could fail", "risk" |
| assumption | 假设 | assumption, validate_by | "assume", "provisional" |
| open_question | 待确认 | question, owner_role, blocking | "unconfirmed", "still require" |
| pattern | 方法模式 | name, problem, solution, when_to_use, when_not_to_use, steps | synthesis only |

**Common fields on every unit**:
- `statement`: one sentence that makes sense on its own.
- `confidence` (0–1).
- `origin`: extracted, synthesised or manual.
- `status`: candidate → reviewed → published → deprecated, or rejected.
- `citations`: document, version, chunk, locator and a verbatim quote.
- `supporting_unit_ids`, `supersedes`.
- `scope`: project, client_ref, industry, process, visibility.
- `validity`: as_of, valid_from, valid_to.
- `entities`, `tags`, `extracted_by`, `review`.

**Rules enforced by the models and the DDL**:
- An extracted or manual unit must have at least one citation.
- A synthesised unit needs citations or at least two supporting units.
- Status reviewed, published or rejected requires a named reviewer.
- An extracted unit with confidence below 0.5 cannot be published unless it is edited.
- Attributes must match the unit's type (discriminated union; extra fields are rejected).

**Rules enforced by the pipeline** (`tools/verify_knowledge.py`):
- Each quote must appear verbatim in its source.
- A statement may not contain a number that is absent from its quotes.
- Supporting-unit references must resolve.
- No forbidden (client-identifying) terms may appear.

## 4. Ontology
**Entity types**: organisation, industry, project, process, system, technology, role, document_type, problem, solution_pattern, deliverable, metric, regulation. People are represented only by role, never by name.

**Entity relations** (allowed from → to, see `schemas/ontology.py`):

| Relation | From | To |
|---|---|---|
| for_client | project | organisation |
| in_industry | organisation, project | industry |
| addresses | project, solution_pattern, deliverable | problem |
| uses_pattern | project, deliverable | solution_pattern |
| uses_system | project, process | system |
| built_with | project, deliverable | technology |
| integrates_with | system, deliverable | system |
| has_problem | process, system, organisation | problem |
| consumes | process | document_type |
| produces | project, process | deliverable, document_type |
| performed_by | process | role |
| measured_by | process, project | metric |
| governed_by | process, project | regulation |
| part_of | process, deliverable | process, project |

**Unit relations**: supports, contradicts, supersedes, derived_from, applies_to.

**Entity resolution**:
1. Normalise names: NFKC, casefold, strip punctuation and legal suffixes. `Acme Ltd.` and `ACME limited` both become `acme`.
2. Auto-merge non-organisation entities when the normalised name matches or embedding cosine is ≥ 0.95.
3. Suggest a merge between 0.88 and 0.95.
4. **Never auto-merge organisations or roles.** A person confirms those merges.
5. Every merge or split is logged in `review_events` and can be undone through `merged_into`.

**Storage**: plain tables with recursive CTEs cover 1–3 hops, which is all the UI needs. The Apache AGE extension (available on Azure PG Flexible) is optional later; there is no separate graph database.

## 5. Pipeline
```
upload → Blob (private) → hash/dedupe → parse (PDF/DOCX/PPTX/XLSX/HTML/MD) → chunk (~800 tokens, keep headings)
      → embed chunks → Pass 1 extraction per chunk (kx-v1) → Pass 2 consolidation per document
      → validate (schemas + verbatim quote + number check) → entity resolution → candidate edges
      → review inbox → publish → embed units → synthesis jobs (nightly / on publish)
```
**Synthesis rules**:
- **Insight**: at least 2 published units sharing an entity or problem. `generality=cross_case` only when the units come from at least 2 different projects. Cites supporting units.
- **Pattern**: a cluster of at least 2 decisions or rules that recur across projects (embedding similarity ≥ 0.85 plus a shared `solution_pattern` or problem entity). Produces name, problem, solution, when/when-not and steps.
- **Lesson**: a decision plus a later stated outcome about the same entity. Never inferred without a stated outcome.
- **Contradiction detection**:
  - `fact_value`: same subject and predicate, different object, overlapping validity, same scope.
  - `rule_outcome`: similar `when`, conflicting `then`.
  - `decision_reversal`: a newer decision on the same entity.
  - `stale`: `valid_to` has passed.
  - Candidate pairs come from rules or from cosine ≥ 0.88 followed by an LLM judge (`entails | contradicts | unrelated`). Only `contradicts` opens a conflict, and a person resolves it.
- **Freshness**: a new document version re-extracts its units. Units whose quotes no longer appear in the new version are proposed for deprecation.

## 6. Retrieval and use
- **Ask our experience**:
  - Hybrid score = 0.7 × vector similarity + 0.3 × keyword rank over published units and chunks, plus graph expansion (same problem or pattern, 1–2 hops).
  - Every answer sentence cites its sources.
  - If no published evidence exists, the assistant says so; it may then show candidate knowledge, clearly labelled.
- **Proposal assistant**: brief → similar projects (graph plus vector), reusable patterns, lessons and risks, and blocking open questions turned into a discovery checklist → draft outline with citations.
- **Visibility**:
  - `confidential` units (client-identifying) never appear in exports or public copy.
  - `public` requires explicit approval and is the only level the website may quote.

## 7. Worked example (anonymised)
Two internal case READMEs were run through `kx-v1` by hand (Client W: spreadsheet-to-ordering system; Client K: statement assessment). The output in `docs/examples/knowledge-units.case-w-k.json` contains:
- 15 extracted units: 7 rules, 3 facts, 2 constraints, 1 decision, 2 open questions.
- 2 synthesised units: the cross-case insight that numbers stay in tested code, and the pattern "AI labels, code computes" with 6 steps.

Validator result: all 17 units pass the schema; all 15 quotes are found verbatim in their sources; no invented numbers; supporting units resolve; 8 client-identifying terms checked, none present.

The example shows why typed units beat plain search. The proposal assistant can immediately surface the reusable pattern, the approval gates ("freeze before invoicing", "send ≠ paid") and the open questions to ask the next wholesale client.

## 8. UX (see wireframe)
The wireframe covers six screens: review inbox, explorer, graph, ask our experience, proposal assistant, and conflicts.

- **Review inbox**: one card per unit showing type, confidence, statement and quote, with approve / edit / change type / reject and keyboard shortcuts.
- **Proposal assistant**: turns a brief into four evidence-backed columns: similar projects, reusable patterns, lessons and risks, and questions to ask.
- **Styling**: brand tokens throughout; the light champagne admin surface matches `/admin`.

## 9. Spaces and tags (T-12)
The knowledge base is organised on two separate axes. Spaces are a hard boundary; tags are for filtering only. The base layer has no folder tree.

**Spaces**: every document and every unit belongs to exactly one space (`space_code`, required).

| Space | Kind | What lives there | Who can search it |
| --- | --- | --- | --- |
| `COMPANY` | company | INNOPRO policies, pricing, contract templates, expense rules, company profile | every project |
| `LIBRARY` | library | de-identified methods, patterns, lessons and checklists | every project (optional toggle) |
| `P-YYYY-NNN` (e.g. `P-2026-001`) | client | one client engagement: briefs, contracts, meeting notes, data, extracted knowledge | that project only |

- **Retrieval scope**: implemented once in SQL (`kb.searchable_spaces(space, include_library)`) and once in Python (`taxonomy.searchable_space_codes`); a test keeps the two in step.
  - It returns the current space, plus `COMPANY`, plus `LIBRARY` when requested.
  - It never returns another client's space.
  - Archived spaces are read-only and drop out of search.
- **Why a hard boundary**:
  - Client material is often under NDA, so content from client A must never appear in a proposal for client B.
  - Scoped search gives cleaner citations.
  - Access can be granted per space (`kb.space_members`, Entra object ids).
  - A finished engagement can be archived, or deleted under contract, as a single unit.
- **Promotion into `LIBRARY`**: knowledge from client projects reaches other projects only by promotion.
  - A reviewer copies a lesson or pattern into `LIBRARY` with `promoted_from` pointing at the original unit.
  - The copy is de-identified: no client name, amounts or identifying detail.
  - Both the database trigger `ku_library_deidentified` and the Pydantic validator reject `LIBRARY` units that have a `client_ref` or `confidential` visibility.
  - The original stays in its client space.

**Tags (facets)**: tags are many-to-many and drawn from a controlled vocabulary (`schemas/taxonomy.py`, seeded into `kb.taxonomy` with EN and ZH labels).
- `industry`, 12 codes: construction, property_management, professional_services, finance_lending, health_aged_care, retail_ecommerce, wholesale_distribution, manufacturing, hospitality_tourism, primary_industries, education, nonprofit_community.
- `process`, 12 codes: lead_to_sale, quote_to_order, order_fulfilment, procure_to_pay, invoice_to_cash, expense_reimbursement, payroll_hr, compliance_reporting, customer_service, project_delivery, document_processing, management_reporting.
- `topic`, 8 codes: ai_automation, systems_integration, data_quality, security_privacy, pricing_commercial, change_adoption, tax_gst, governance.
- Document kind (`contract`, `proposal`, `meeting_notes`, …) and knowledge-unit type (fact, rule, lesson, …) are separate fields. The unit type is set automatically by extraction.
- Tags suggested by the AI on upload are stored with `confirmed = false` until a person accepts them. Unknown codes are rejected, so a new code is added to `schemas/taxonomy.py` and then to the seed.
- Tags never grant or restrict access; only spaces do.

**Database**: `db/migrations/002_spaces_taxonomy.sql`, applied with `python tools/apply_migrations.py`. It is additive and idempotent, and rows that existed before it are backfilled into `COMPANY`. It creates:
- `kb.spaces` and `kb.space_members`
- `kb.taxonomy`, `kb.document_facets` and `kb.unit_facets`
- `space_id NOT NULL` on documents and units
- `knowledge_units.promoted_from`

**UX**:
- **Space switcher**: shown at the top of the knowledge screen.
- **Tag chips**: filter the list.
- **"Ask our experience"**: searches the current space plus `COMPANY` by default, with a "include method library" toggle.

## Appendix A: expense document extraction
**Schema**: `schemas/expense_models.py::ReceiptExtraction`. The extractor only reads printed values; code does all arithmetic and checks.

| Field | Notes |
|---|---|
| kind | tax_invoice / receipt / screenshot / bank_line / other |
| merchant_name, merchant_gst_number, invoice_number, issue_date | as printed |
| currency, total_amount, gst_amount | `total_amount` is GST-inclusive as printed. Null when absent; never computed by the model |
| amount_excl_gst, gst_inclusive_statement, gst_standard_rate_all_items_statement | payment-information evidence for documents over NZ$200. A bare "incl. GST" label sets only `gst_inclusive_statement`, which is informational |
| recipient_name, recipient_identifier | buyer details for documents over NZ$1,000 (identifier = address, phone, email, NZBN, trading name or website) |
| payment_method, line_items, description | optional |
| suggested_category | from a fixed list of 13 categories |
| field_confidence | per field; any field below 0.8 is highlighted for the submitter |

**Checks** (`run_checks`):
- GST equals 3/23 of the NZD total, within a 2-cent tolerance. Otherwise warn (zero-rated or mixed items).
- Taxable supply information (TSI) completeness prompts, following the tiers in Inland Revenue's IR320 TSI table. These are advisory and not tax advice; the accountant confirms GST claims. A complete tier returns `ok`, an incomplete tier returns `warn`, and neither ever blocks submission.
  - **$200 or less:** seller name, date, description of goods/services, and total.
  - **Over $200 up to $1,000:** the above plus the seller's GST number and payment information, either:
    - total incl. GST plus a statement that GST is included **and charged at the standard rate on all listed goods/services** (a bare "incl. GST" label does not satisfy this option), or
    - amount excl. GST + GST amount + total incl. GST.
  - **Over $1,000:** all of the above plus the recipient's name and an identifier (address, phone, email, NZBN, trading name or website).
  - Foreign-currency documents: the tiers are not applied (info only).
  - The extractor only reports what is printed. Code decides which tier applies.
- Future dates and non-positive amounts block submission.
- Low-confidence fields trigger a confirmation prompt.

**Deduplication**:
1. SHA-256 of the file.
2. Normalised `merchant | date | total | currency`, which catches a photo and a PDF of the same purchase.

**Extractor routing**: Azure Document Intelligence prebuilt receipt/invoice for receipts and invoices; a multimodal model with this JSON Schema for screenshots and non-standard documents.

## Open items for Robin
- Who approves the Finance Director's own expenses?
- Which documents may be uploaded as `public`?
- Whether past cases may be named (default: anonymised codes).
