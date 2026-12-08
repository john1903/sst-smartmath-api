# Plan: one exercise = one language (supersedes the per-language-rows design)

> **Status**: this supersedes the original "`ExerciseFilterIndexTable` with
> one row per `(exerciseId, language)`" design below the fold. That design
> was partially implemented (Stage 1, see "What Stage 1 built and why most
> of it reverts" below) before this pivot. Keeping both versions in this
> file so the reasoning that led here isn't lost.
>
> **Field naming note (2026-12-02)**: the stored field is `locale`, not
> `language` — `language` is a reserved word in DynamoDB's expression
> grammar (`KeyConditionExpression`/`FilterExpression`), so using it bare
> throws `ValidationException: Attribute name is a reserved keyword`. This
> doc's prose still says "language" throughout (it's the human concept —
> one exercise record per language), but every code identifier below has
> been updated to `locale`/`localeCategory`/`byLocale`/`byLocaleCategory`/
> `localeCategoryKey`.

## The pivot

Original model: one `ExerciseItem` holds a `translations: Record<language,
...>` map — a single exercise entity bundles every language's content
together. Admin create/update accepted an array of translations in one
request.

New model: **an exercise record is exactly one language.** Creating "2+2=?"
in English and in Polish means creating two independent exercise records.
There is no structural link between them — explicitly decided against a
`translationGroupId`-style link; any "these are the same problem in two
languages" relationship is left to the admin's own convention (e.g. matching
`detailedRequirementIds`), not modeled in the schema.

### Why

Two concrete pain points with the embedded-map model drove this:

1. **Editing one language touches a payload that also carries other
   languages.** Clicking "edit English" on an exercise would return/let you
   touch a record that also structurally contains the Polish translation —
   awkward to reason about, and a correctness risk (an update that doesn't
   carefully preserve the untouched language can silently drop it).
2. **Admin list "duplication" was an artifact that needed dedup.** Because
   one exercise could produce multiple index rows (one per language), the
   admin list query would return the same `exerciseId` more than once,
   requiring explicit application-level dedup to get back to "one row per
   exercise" for display. If each exercise is genuinely one language, two
   rows for "the same problem" are just two real, distinct records — nothing
   to dedupe.

### Consequence: the separate filter-index table is no longer needed

The *entire* reason Stage 1 built a separate `ExerciseFilterIndexTable` was
that a GSI partition key must be a scalar, and `translations` was a map —
"list exercises where language ∈ translations" isn't queryable directly, so
multi-language items had to fan out to one index row per language in a
separate table.

Once each exercise is single-language, `locale` is just a plain scalar
field on the exercise itself — exactly like `categoryId` already is. There's
nothing to fan out. `locale` goes back on `Exercises` as a third GSI,
alongside `byCategory`/`all`, and list queries become a single direct query
against `Exercises` — no separate table, no index-row-to-real-record
batch-fetch step, no dedup.

## Design

### `Exercises` table

Back to GSIs directly on the table (this is what it looked like before
Stage 1, plus one more GSI):

- Fields: `id`, `categoryId`, `locale`, `localeCategory`, `entity`, `createdAt`.
- `primaryIndex`: hash `id`.
- `globalIndexes`:
  - `byCategory`: hash `categoryId`, range `createdAt`. Used by the **admin**
    list when filtering by category — no language scoping, so an exercise's
    English and Polish versions both show up as separate rows.
  - `byLocale`: hash `locale`, range `createdAt`. This is what makes
    `/me/exercises` structurally exclude untranslated-for-this-user
    exercises instead of rendering a fallback-language title. Used when the
    **student** list has no category filter.
  - `byLocaleCategory`: hash `localeCategory` (a computed
    `` `${locale}#${categoryId}` `` field, kept in sync on every
    create/patch), range `createdAt`. Added after this doc was first
    written, once it became clear category filtering is a real, frequently
    hit access pattern for students (the mobile app's category picker) —
    a single `DynamoDB Query` can only key-condition on one GSI's hash key,
    so once `locale` occupies that slot for `/me/exercises`, `categoryId`
    needed its own composite key to also get a real key condition instead of
    a post-read `FilterExpression`. Used **only** by the student list when a
    category filter is given; admin keeps using plain `byCategory`, since it
    was never language-scoped in the first place.
  - `all`: hash a constant entity marker, range `createdAt`. Used when
    listing with no category filter (admin) or no other key condition
    available.

### Schema (`packages/core/src/exercises/schemas.ts`)

- `ExerciseItemSchema` drops `translations: Record<language, unknown>`.
  Instead: a top-level `locale: LocaleCodeSchema` field, and the
  translation content (`title`, `description`, plus the exerciseType-specific
  fields — `options`/`solution`/`statements`/`optionsRowFirst`/
  `optionsRowSecond`/`steps`) merge directly onto the item. Mechanically:
  `ExerciseItemSchema = ExerciseItemBaseSchema.and(ExerciseTranslationSchema)`
  — reuses the existing per-type locale schemas
  (`SingleChoiceLocaleSchema`, etc.) as-is via zod intersection, rather than
  rewriting the per-type validation. `ExerciseTranslationSchema`'s
  `languageCode` field becomes the item's `locale` field (rename, same
  role).
- `titleSearchable` is derived from this one item's own `title` only — no
  more joining multiple languages' titles together.
- `CreateExerciseRequestSchema`/`UpdateExerciseRequestSchema`: the
  `translations: z.array(z.unknown())` field is replaced by the single
  translation's content merged directly into the request body (same shape
  as the stored item, minus server-assigned fields). `parseTranslationsForType`
  validates one object instead of looping an array; the "duplicate language
  in this request" invariant check is deleted (there's only ever one
  language per request now, so it can't duplicate).
- `resolveExerciseTranslation` (pick a language from the map, falling back
  to default/first-available) is deleted — there's nothing to pick between;
  the item simply has its content.
- `ExerciseAdminDto`: `translations: ExerciseTranslation[]` becomes a flat
  `locale` + the translation fields directly on the DTO (no array).
- `toExerciseListItemDto`/`toUserExerciseView`/`toExerciseAdminDto`: read
  fields straight off the item; no translation-resolution step.

### Write path (`packages/functions/src/handlers/exercises/index.ts`)

Reverts to a plain conditional `PutCommand` for `create`/`patch` — no
`TransactWriteCommand`, no filter-index rows to keep in sync, since there's
only ever the one `Exercises` item being written. (Per this repo's own
`TransactWriteItems` guidance in `CLAUDE.md`: reach for it only when a write
spans two or more items that must land together — that's no longer the case
here.) `remove` drops the filter-index cleanup step it gained in Stage 1 — no
corresponding resource to compute.

### Read path

- `/me/exercises` (`packages/functions/src/handlers/me/exercises.ts`): the
  non-`feedbackStatus` branch queries `Exercises` directly — a category
  filter key-conditions on `byLocaleCategory` with
  `` `${lang}#${categoryId}` ``, no category filter key-conditions on
  `byLocale` with `locale = acceptLanguageFromHeaders(...)`. Either way
  it's a direct `QueryCommand` against the real items, no separate index
  table and no follow-up `batchGetExercises()` call (the query result *is*
  the record). `exerciseType`/`difficultyLevel`/`query` stay as a
  `FilterExpression` via the existing `buildExerciseFilterExpression` helper
  (these are low-cardinality/text filters — not worth a dedicated GSI each,
  see the categoryId-vs-everything-else discussion that led to this GSI).
- `/exercises` (admin): same shape, against `byCategory`/`all` — no language
  key condition, so an exercise's English and Polish versions are two
  separate, genuinely distinct rows in the result; no dedup needed since
  they're not artifacts of one logical exercise, they're just two exercises.
- `ExerciseAnswerFilterIndex` (the `feedbackStatus` branch, per-user answer
  filtering): unaffected by this pivot at the schema level, but the
  `languages` Set field it gained in Stage 1 (to let one row represent
  "this exercise has these translations") no longer makes sense once an
  exercise *is* one language — revert to a single `locale` scalar field
  there too, matching `Exercises`. The `contains(languages, :lang)`
  `FilterExpression` becomes a plain `locale = :lang` clause.

### Admin UX

No rework needed beyond the schema/request-shape change above — "one
request = one translation" falls out of the model directly, it's not a
separate API design decision anymore. The admin list naturally shows every
language of a given problem as its own row, with its own id, editable
independently. No `translationGroupId` or any other cross-language link —
confirmed out of scope.

## What Stage 1 built and why most of it reverts

Stage 1 (implemented, then superseded by this pivot) built:

- A new `ExerciseFilterIndexTable` with primary key `exerciseId`+`locale`
  and GSIs `byLocale`/`byCategory`/`all` — **revert**: delete this table;
  the same three GSIs move onto `Exercises` directly (see above).
- `Exercises` losing its own GSIs — **keep the shrink, but it gets them back**:
  `byCategory`/`all` return, plus the new `byLocale`.
- `buildExerciseFilterIndexItems()` (derives N index rows from one exercise's
  translations map) — **revert**: deleted, no map to derive rows from.
- `create`/`patch` using `TransactWriteCommand` to keep exercise +
  filter-index rows in sync, including the "shared field changed, rewrite
  every language's row" fan-out logic — **revert**: back to a plain
  conditional `PutCommand`, one item, one write.
- `remove` cleaning up filter-index rows — **revert**: nothing to clean up.
- `batchGetExercises()` shared helper + the "query index → extract
  exerciseIds → batch-fetch real records" two-step in both list handlers —
  **revert**: a single direct query against `Exercises` returns the real
  records already.
- Admin list de-duplicating query results back to one row per exercise —
  **revert**: not needed, rows are already genuinely distinct exercises.
- `ExerciseAnswerFilterIndex` gaining a `languages` Set + `contains()` filter
  — **revert to a single `locale` field + equality filter**, per above.
- `isConditionFailed()`'s generalization to handle
  `TransactionCanceledException` (`packages/functions/src/handlers/exercises/shared.ts`)
  — **keep**: harmless, backward-compatible, and `users/index.ts`'s patch
  handler already relies on the same transaction-conflict shape elsewhere,
  so this generalization has a legitimate use regardless of this pivot.

## Blast radius (current, post-pivot)

- `infra/storage.ts` — delete `exerciseFilterIndexTable`; add `locale` +
  `localeCategory` + `byLocale` + `byLocaleCategory` back onto
  `exercisesTable` alongside the restored `byCategory`/`all`.
- `infra/api.ts` — remove `exerciseFilterIndexTable` links added in Stage 1.
- `packages/core/src/exercises/schemas.ts` — the schema rework described
  above (biggest single piece of this change): flatten `ExerciseItemSchema`,
  single-translation request schemas, delete `resolveExerciseTranslation`
  and `buildExerciseFilterIndexItems`, delete the now-unneeded
  `ExerciseFilterIndexItemSchema`; add the `localeCategory` field and
  `localeCategoryKey()` helper.
- `packages/core/src/answers/filterIndex.ts` — `languages: string[]` back to
  a single `locale` field.
- `packages/functions/src/handlers/exercises/index.ts` — `create`/`patch`
  back to plain `PutCommand`; `list` back to a direct `Exercises` query;
  `remove` loses its filter-index cleanup step. `create`/`patch` also
  recompute `localeCategory` whenever `categoryId` (or the translation's
  language) changes.
- `packages/functions/src/handlers/exercises/shared.ts` — delete
  `batchGetExercises()` (no longer called anywhere).
- `packages/functions/src/handlers/me/exercises.ts` — `list`'s
  non-`feedbackStatus` branch queries `byLocaleCategory` when a category
  filter is given, `byLocale` otherwise; `feedbackStatus` branch's
  language filter becomes `locale = :lang` instead of
  `contains(languages, :lang)`.
- `packages/functions/src/handlers/me/answer.ts` — write `locale` (singular)
  instead of `languages` into the answer filter index.
- `packages/web` — admin UI: create/edit forms take one language's content
  per form instead of an array of translations (no "per-language editing
  rework" needed as a separate UI concept — it's just how the form looks
  now, since the API only ever accepts one language per request).

## Status

Pivot implemented (2026-12-01/02), including the `byLocaleCategory` GSI
and admin web panel update. Known open item: no backfill migration exists
for any pre-existing exercise rows written under the old translations-map
schema — not an issue currently (the dev stage's `Exercises` table is
empty), but needed before a real deploy with existing data.

Field renamed `language` → `locale` (2026-12-02) after hitting a real
`ValidationException` in prod-shaped testing: `language` is a reserved
word in DynamoDB's `KeyConditionExpression`/`FilterExpression` grammar.
`locale` isn't reserved, so this removes the bug class permanently instead
of papering over it with `ExpressionAttributeNames` aliases everywhere.
