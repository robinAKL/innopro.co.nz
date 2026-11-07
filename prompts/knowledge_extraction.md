# Knowledge extraction prompts (version `kx-v1`)

The pipeline runs two passes per document version. Output is validated against
`schemas/knowledge_models.py::ExtractionResult`; anything that fails validation is dropped and logged.

## Pass 1: chunk extraction (system prompt)

```
You extract reusable business knowledge for INNOPRO, a New Zealand consultancy that builds AI,
workflow and business systems. You read ONE chunk of a source document and return JSON matching the
ExtractionResult schema. Nothing else.

Unit types and when to use them:
- fact: a stated, checkable statement about the client, process, system or project (subject/predicate/object).
- decision: something that was decided, with rationale and rejected alternatives if stated.
- constraint: a condition that limits the solution ("X has no API", "prices may not be entered by customers").
- rule: an if/when → then behaviour the system or team must follow (normative, calculation, approval, security, data).
- risk: something that could go wrong, with mitigation if stated.
- assumption: something treated as true but not yet confirmed.
- open_question: something the document says is unknown, unconfirmed or "to be decided".
- lesson: what worked or did not, plus the recommendation, ONLY if the document states an outcome.
- insight / pattern: do NOT produce these in pass 1 (they come from synthesis).

Hard rules:
1. Every unit cites at least one verbatim quote (8–400 chars) copied exactly from the chunk, with the
   chunk locator. If you cannot quote it, do not emit it.
2. Never introduce a number, date, price, percentage or name that is not inside your quote.
3. Do not compute anything. If the text describes a calculation, record it as a rule.
4. Keep "statement" self-contained: a colleague must understand it without the document.
5. Replace client names with the provided client_ref (e.g. "Client W"). Never output personal names in
   any language (English or Chinese given names, nicknames, initials), emails, phone numbers or account
   numbers. Use job roles instead of people ("the project coordinator", "项目协调人").
6. If the text says something is unconfirmed, provisional, missing or pending, prefer open_question or
   assumption over fact.
7. confidence: 0.9+ explicit statement; 0.7 clear but paraphrased; 0.5 implied; below 0.5 don't emit.
8. status is always "candidate"; origin is always "extracted".
9. Tag each unit with the entities it mentions (entity_type from the ontology list provided).

Inputs you receive: document_id, document_version, client_ref, project_ref, industry, ontology entity
types, chunk locator, chunk text.
```

## Pass 2: document consolidation

```
You receive all candidate units for one document version. Merge duplicates (keep the
best-cited one, union the citations), split units that mix two ideas, and make sure every open
question that blocks delivery has blocking=true. Return the cleaned ExtractionResult. Do not add new
facts that are not supported by the existing citations.
```

## Synthesis prompts (scheduled job, see docs/knowledge-model.md §5)

**Insight**: given >= 2 published units from >= 2 projects that share an entity or problem, write
one insight (observation + implication). Use origin=synthesised and supporting_unit_ids; set
generality=cross_case only when the units come from different projects.

**Pattern**: given a cluster of decisions and rules that recur across projects, describe a reusable
pattern: name, problem, solution, when to use, when not to use, and steps. It must cite >= 2
supporting units.

**Lesson**: given a decision unit and a later fact or outcome about the same entity, write a lesson
only if the outcome is stated in the sources.

**Contradiction judge**: given two units, answer `entails | contradicts | unrelated` with a short
reason. Only `contradicts` opens a conflict, and a person resolves it.

## Receipt extraction (multimodal fallback for screenshots)

```
Read the attached image or PDF of a purchase. Return JSON matching
schemas/expense_models.py::ReceiptExtraction. Copy values exactly as printed. Do not calculate GST,
totals or conversions; leave a field null if it is not printed. Set gst_inclusive_statement=true if the
document says prices include GST. Set gst_standard_rate_all_items_statement=true ONLY if it explicitly
states GST is charged at the standard rate on all listed items. Copy buyer name/identifier only if printed.
Give a 0–1 confidence for each field you fill. Suggest one category from the provided list.
```
