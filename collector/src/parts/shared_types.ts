
// UTILS


export type OneOrMore<T> = [T, ...T[]]


// GENERIC META STRUCTURES (common to sources and dist)


export interface MetaLanguage {
    local:string
    english:string
    pop:number|null  // Null for confirmed dead languages
    direction:'ltr'|'rtl'
}

export interface MetaTranslationName {
    // NOTE Guaranteed to have either local or english (but might not be both) when published
    local:string
    local_abbrev:string
    english:string
    english_abbrev:string
}

export interface MetaRestrictions {
    /* Restrictions that (1) commonly apply to translations and (2) commonly affect users

    These are designed to aid automated selection/elimination of translations for most use cases
        but are not exhaustive and users will still need to take responsibility themselves for
        appropriately using/not using translations.

    If there are complex interactions between conditions
        e.g. Verse limitations apply to commercial use but not other uses
        Then create multiple custom licenses to account for the various possibilities

    Not all conditions are included
        For example some translations forbid unchristian use
            e.g. https://ebible.org/Scriptures/details.php?id=ukr1996
        But such conditions are too vague and varied to usefully categorise and this service is
        already expected to be almost exclusively used by mainline Christians.
        If a condition _is_ "likely" to affect users then the `forbid_other` should be true.

    */

    // There are limits on how much may be quoted for digital use
    // NOTE Print restrictions should be manually reviewed by developers and don't apply here
    forbid_limitless:boolean

    // Commercial use is forbidden
    forbid_commercial:boolean

    // Modifying the text is forbidden either entirely or if publishing under a different license
    forbid_derivatives:boolean|'same-license'

    // The owner of the translation must be attributed whenever the text is used
    forbid_attributionless:boolean

    // Other conditions that are significant enough to potentially be an issue for some users
    // NOTE Licenses will always have slight variations so this should only be used if "significant"
    forbid_other:boolean
}

export interface MetaStandardLicense {
    name:string
    restrictions:MetaRestrictions
}

export interface MetaCopyright {
    attribution:string  // The minimum required by the licenses (or just owner name if not required)
    attribution_url:string  // Link to translation on owner's website
    licenses:{license: string|MetaRestrictions, url:string}[]
}


// DIST


// Common to bibles/glosses/notes/etc
export interface DistManifestItem {
    name:MetaTranslationName
    year:number  // Year of first FULL publication (all its testaments), not of a later revision
    books_ot:true|string[]
    books_nt:true|string[]
    copyright:MetaCopyright
    direction:'ltr'|'rtl'
    tags:MetaTag[]
    partial?:string[]  // Book ids that have only partial content (so apps can warn users)
    script?:string  // ISO 15924 script, Title Case, e.g. 'Hans', 'Hant' (omit if unambiguous)
    region?:string  // ISO 3166-1 alpha-2, uppercase, e.g. 'HK', 'TW' (if script alone is ambiguous)
}

export interface DistTranslation extends DistManifestItem {
}

export interface DistGloss extends DistManifestItem {
}

export interface DistNotes extends DistManifestItem {
}


/* Tags:
    recommended: Only one per language (or per script if multiple), the best default for most people
    archaic: Uses old language (only used when year is modern as can assume all old are archaic)
    questionable: Substantial criticism or concerning origins
    niche: Only useful for academic study or for people with a certain ideology

    New Testament source text (mutually exclusive, omit if mixed or not clearly either)
    byz: NT mostly based on the Byzantine/Majority text tradition (e.g. KJV, MSB)
    alex: NT mostly based on the Alexandrian/critical text tradition (e.g. BSB, ESV)

    Literalness score from 1 (high) to 5 (low) (mutually exclusive)
    1: So literal that it is not gramatically correct at times (e.g. LSV)
    2: Readable English but awkward and hard to understand at times (e.g. ESV/NASB)
    3: Easily readable with rephrasing only when necessary (e.g. BSB/NIV)
    4: Frequent rephrasing to help modern readers (e.g. NLT)
    5: Constant rephrasing that is highly interpretive (e.g. MSG)
*/
export type MetaTag = 'recommended'|'archaic'|'questionable'|'niche'|'byz'|'alex'
    |'literal1'|'literal2'|'literal3'|'literal4'|'literal5'


export interface DistManifest {
    bibles:Record<string, DistTranslation>
    glosses:Record<string, DistGloss>
    notes:Record<string, DistNotes>
    languages:Record<string, MetaLanguage>
    language2to3:Record<string, string>
    languages_most_spoken:string[]
    books_ordered:string[]
    book_names_english:Record<string, string>
    licenses:Record<string, MetaStandardLicense>
}


export interface BookSection {
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
    heading:string|null  // null if same as chapter heading (to reduce data transfer required)
}


export interface DistTranslationExtra {
    book_names:Record<string, BookNames>
    chapter_headings:Record<string, string[]>
    sections:Record<string, BookSection[]>
    wj_markup:boolean  // True if any book marks the words of Jesus (char style "wj")
}


// Text to help users choose between translations in a list (every part optional)
export interface DistDescription {
    english?:string  // Short English description (max 100 chars, ideally <80)
    local?:string  // Same but in the translation's own language (omitted if that is English)
    provenance?:string  // Short label for what it derives from, e.g. "ASV" (omit if original)
}


// One section's importance/popularity stats, self-describing via an explicit verse range
export interface SectionStat {
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
    importance:number  // 1-5 theological/doctrinal/narrative weight
    popularity:number  // 1-5 cultural fame (including to non-religious people)
    reason?:string  // Short generation rationale (may be omitted from the published file)
}


// The whole sections.json resource (translation-independent, keyed by USX book code)
export interface DistSectionData {
    model:string  // Provenance, e.g. "claude-opus-4-8"
    generated:string  // ISO date the stats were generated
    sections:Record<string, SectionStat[]>  // Book code -> sections in canonical order
}


// One section of the shared (eng_bsb) breakdown, headed in a particular language
export interface SectionHeading {
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
    heading:string  // Never empty (chapter openings get the chapter's heading)
}


// Which language (and script, if it has several) a section headings file is in
export interface SectionHeadingsLanguage {
    language:string  // fetch.bible language code
    script?:string  // ISO 15924 code, only where the language is published in several scripts
}


// `sections/headings/<id>.json`: the shared sections headed in one language
export interface DistSectionHeadings extends SectionHeadingsLanguage {
    sections:Record<string, SectionHeading[]>  // Book code -> every section in canonical order
}


// sections/headings/index.json: headings file id -> its language
export type DistSectionHeadingsIndex = Record<string, SectionHeadingsLanguage>


// FORMATS

export interface BookNames {
    // WARN All of these may be an empty string if the data isn't available
    normal:string
    long:string
    abbrev:string
}


export interface BibleJsonHtml {
    book:string
    name:BookNames
    contents: string[][][]
}

export interface TxtHeading {
    type:'heading'
    contents:string
    level:1|2|3
}

export interface TxtNote {
    type:'note'
    contents:string
}

export type TxtContent = string|TxtHeading|TxtNote

export interface BibleJsonTxt {
    book:string
    name:BookNames
    contents: TxtContent[][][]
}

export interface BibleJsonTypst {
    book:string
    name:BookNames
    contents:string[][][]
}

// Legacy uncategorised cross-references (crossref/{small,medium,large}/{book}.json)
export type CrossrefSingle = [string, number, number]
export type CrossrefRange = [...CrossrefSingle, number, number]
export type CrossrefData = Record<string, Record<string, (CrossrefSingle|CrossrefRange)[]>>

// Categorised cross-references for the whole Bible: crossref/categorised/very_high.json,
// high_plus.json and medium_plus.json (each including every stronger link), plus the same names
// with "_no_relevant" leaving out the relevant category
// NOTE Links are grouped by category then strength, so neither is repeated per link. Each link
//      is stored once (the earlier passage first), so clients index both directions themselves.

// The cross-reference categories
export type CrossrefCategory = 'quotation'|'parallel'|'allusion'|'mention'|'relevant'

// A passage: single verse [book, ch, v] or range [book, ch, v, end_ch, end_v]
export type CrossrefSpan = [string, number, number] | [string, number, number, number, number]

// One cross-reference: the earlier passage, then the later one
export type CrossrefPair = [CrossrefSpan, CrossrefSpan]

// How worthwhile a link is: very_high = essential counterpart, high = strong, medium = worthwhile
export type CrossrefStrength = 'very_high'|'high'|'medium'

// A whole file: category → strength → links
export type CrossrefsData =
    Partial<Record<CrossrefCategory, Partial<Record<CrossrefStrength, CrossrefPair[]>>>>

export interface GlossesData {
    trans_id:string
    book:string
    // NOTE Compact format used not just for transport but to reduce memory use in clients
    //      As glosses with original words are basically 2x a whole bible
    // NOTE word should include diacritics and punctuation if any (can strip in client)
    contents:[string, string][][][]  // chapters > verses > words > [word, gloss]
}

export interface MultiVerseNote {
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
    contents:string
}

export interface NotesData {
    notes_id:string
    book:string
    verses:Record<string, Record<string, string>>  // Single verses organised by chapter and verse
    // NOTE No separate prop for chapters as more logical to break down by section than chapter
    ranges:MultiVerseNote[]  // Notes that span multiple verses and/or chapters
}

export interface SearchData {
    id:string
    source:string
    url:string
    books:Record<string, string[][]>  // book -> chapter -> verse (string of space-separated codes)
}
