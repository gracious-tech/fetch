# Section headings: adding a language

`section_headings/<id>.json` holds one shared set of Bible sections (eng_bsb's breakdown, the same
ranges as `sections.json`), headed in a language. The collector's `sections` command publishes each
file as `sections/headings/<id>.json` and lists them in `sections/headings/index.json`. The client
reads them via `fetch_section_headings_index()` and `fetch_section_headings(id)`.

`eng` is eng_bsb's own headings. Every other language is translated from them by
`.bin/gen_section_headings.ts`, which calls the `claude` CLI (no API key needed). Each source entry
keeps the `english` it was translated from, so a later BSB change makes the script redo just those.


## 1. Choose the reference translation

Headings follow the names, terms and heading style of one existing translation, so they sit
naturally beside the Bibles people read. Choose it by sampling, not by tags alone:

- List the language's translations: `ls collection_official/dist/bibles | grep '^<lang>_'` and
  check each one's `name`, `year` and `tags` in `collection_official/dist/manifest.json`.
- Sample each one: some headings in its `extra.json` and a few verses from its `txt/` files (e.g.
  MAT 1:18, JHN 3:16, GEN 2:4) to see its language and how it names God, Jesus and people.
- It must be **modern** (current language, not an archaic revision) and **Protestant** (not a
  Catholic translation or Catholic name forms). Prefer a complete Bible with its own headings.
- If nothing qualifies, set `reference: null`. The prompt then asks for the usual names and terms
  of modern Protestant Bibles in that language.

Example (vie): vie_bib (OVCB 2015, Biblica) chosen. vie_vlt copies OVCB's headings, has only 8 OT
books and uses "Thiên Chúa"; vie_kt is the 1925 text ("Đức Chúa Jêsus").

Before any full run, check that the reference's names and key terms are the familiar ones by
grepping its text for a few names (e.g. Samson, Nicodemus, Laodicea) and terms (Noah's ark, the
Ark of the Covenant, tabernacle, covenant, elders). If they aren't, set `names` (below). Finding
this after a full run means translating everything twice (cmn: CSB's names, spa: NBV's "barco",
"cofre" and "santuario").

Also check the reference's headings are its own: the collector fills a translation's missing
headings from a same-language sibling, so `extra.json` may hold another translation's (compare with
`<para style="s1">` in its `usx/`). If they're borrowed, set `headings` (below). Example (fra):
fra_sbl has none of its own; its `extra.json` shows the Catholic fra_ncl's ("Capharnaüm").


## 2. Configure the language

Add an entry to `LANGUAGES` in `.bin/gen_section_headings.ts`. The key is the file id: the
fetch.bible language code, plus a script suffix only where a language has several scripts (e.g.
`cmn_hans` with `language: 'cmn', script: 'Hans'`).

- `name`: English name used in prompts (include the script if relevant).
- `reference`: the translation chosen above, or `null`.
- `names`: a Bible to spell names and key terms like instead of the reference, when the
  reference's names or terms would be unfamiliar to most readers (cmn: CSB retransliterates almost
  every name, so names follow the Chinese Union Version; spa: NBV's terms, so NVI's).
- `headings`: a translation to show headings from, when the reference has none of its own (fra:
  fra_lsg's, as fra_sbl is a modernised Segond).
- `notes`: extra prompt rules, e.g. the casing to use (vie: Title Case everywhere).
- `allowed`: a regex every character must match (catches wrong-script output).
- `title_case`: for Title Case languages, the words that stay lowercase (enables a casing check).


For a second script of the same language, convert rather than translate, so both read the same.
cmn_hant is cmn_hans converted with opencc-js (`cn` → `tw`). Afterwards the forms CUV/CSB don't use
were swapped (盃→杯, 昇→升, 忿→憤, 兇→凶…), plus OpenCC's mis-picks (亞乾→亞干, 籤印→簽印, 幹餅→乾餅,
面酵→麵酵). Then `--check` it. Fix wording problems in the source script and reconvert.
srp_latn is srp_cyrl transliterated letter by letter (љ→lj, њ→nj, џ→dž; digraphs capitalised as
Lj/Nj/Dž), keeping each entry's `english`.


## 3. Translate

```bash
node .bin/gen_section_headings.ts <id> rut mrk   # Trial: review names, casing and meaning first
node .bin/gen_section_headings.ts <id>           # Everything (skips headings already current)
```

The script translates book by book, giving the model the reference's opening text and its own
headings for each section. Redo a book with `<id> <book> --force`. A full run takes a few minutes.


## 4. Check, fix and harmonise

```bash
node .bin/gen_section_headings.ts <id> --check      # Blind back-translation + judge
node .bin/gen_section_headings.ts <id> --fix        # Retranslate report items marked "drift"
node .bin/gen_section_headings.ts <id> --harmonise  # One rendering per repeated English heading
node .bin/gen_section_headings.ts <id> --check      # Recheck (only books that changed)
```

`--check` back-translates each book without showing the English, then a judge compares the result
with the English. It writes `.private/section_headings/<id>.check.json` with `drift` (changed
meaning) and `minor` flags, English headings translated more than one way, and mechanical issues.
It saves after each book, so if a run fails partway just run it again.

Review every flag before running `--fix`:

- Look up the reference's wording for that passage. If the flagged term is the reference's own
  (vie: "Đấng Tạo Hóa" for Ancient of Days, "quở" for cursing the fig tree, "vua" for Ezekiel's
  prince), keep it: set `severity` to `minor` and prefix the note with `KEPT (follows <ref>
  wording):`.
- Mark real problems (wrong meaning, ambiguity, unnatural wording that isn't the reference's) as
  `drift`, adding a hint to `note` if useful (e.g. the reference's term). `--fix` retranslates only
  those, using the note as feedback, then rechecks them.
- Fix mechanical issues by hand in the source JSON or by adjusting the config (e.g. `allowed`).
- `--harmonise` can only choose among existing renderings, so it can't add new meaning errors.
  Groups still listed afterwards are fine if their context really differs (e.g. Matthew's "kingdom
  of heaven" vs Mark's "kingdom of God").

Don't publish a language with unexplained drift. When reporting back, list what was kept and why.


## 5. Publish

```bash
.bin/collector_official sections   # Builds the collector, writes dist/sections/
git -C collection_official/dist add sections && git -C collection_official/dist commit -m "..."
cd collection_official && node ../collector/dist/index.js publish plan sections
```

With the user's approval of the plan (after `aws sso login`), run the `publish apply <id>` it
prints.

Then check `https://v1.fetch.bible/sections/headings/index.json` lists the language. Commit the
source JSON and the script's config change.
