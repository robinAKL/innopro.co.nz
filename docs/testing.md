# Testing against the live INNOPRO environment

Rules adopted after incident T-19, when an end-to-end test cleanup deleted a real upload:

1. **Test data lives only in `ZZ-` spaces.** Tests pass an explicit `space_code` such as `ZZ-E2E-001` on
   confirm. They never rely on the auto-proposed `P-YYYY-NNN` codes, because those belong to real clients.
2. **Test identities start with `e2e-`.** In-process tests override `require_staff` with
   `Staff(user_id="e2e-…")`, so every row a test creates is attributable.
3. **Cleanup goes through `tools/purge_test_space.py` only.**
   - It refuses any non-`ZZ-` space.
   - It refuses if any document or intake item in the space was created by a real user.
   - It shows a dry run unless you pass `--yes`.
   - Never delete by hand-written `DELETE` statements on production.
4. **Blob soft delete (14 days) and container soft delete must stay enabled** on `stinnopro3aenup`. This
   is how the T-19 upload was recovered.
5. Prefer offline tests (`python tests/test_ingest.py`, `python tests/test_schemas.py`). They need no Azure
   access. UI layout checks use a local static server with an in-page fetch mock, never production data.
