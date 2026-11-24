
// Types specific to collector

import type {MetaTranslationName, MetaCopyright, MetaTag, SectionHeading,
    SectionHeadingsLanguage} from './shared_types'


export interface CollectionConfig {
    integrations: {
        aws: {
            bucket:string,
            region:string,
            cloudfront:string,
        },
    },
}


export type TransServiceId = 'ebible'|'dbl'|'door43'
export type GlossesServiceId = 'gbt'
export type GeneralServiceId = TransServiceId|GlossesServiceId
export type TransFormat = 'usx'|'usfm'


export interface SourceProps<ServiceIds=GeneralServiceId, PossibleFormats=null> {
    service:ServiceIds|'manual'
    format:PossibleFormats  // Only for standard formats, not custom ones
    updated:string  // yyyy-mm-dd (applies to first url if array)
    revision:number  // 0 if not used (applies to first url if array)
    url:string|string[]|null  // Multiple when split across sources (e.g. OT + NT zips to merge)
}


export interface CommonSourceMeta
        <ServiceIds extends string=GeneralServiceId, PossibleFormats=null> {
    name:MetaTranslationName
    year:number|null  // Year of first FULL publication (all its testaments), not of a later revision
    direction:'ltr'|'rtl'
    copyright:MetaCopyright
    tags:MetaTag[]
    ids:Partial<Record<ServiceIds, string>>
    source:SourceProps<ServiceIds, PossibleFormats>
    notes?:string  // Notes relevant to sourcing the translation and any issues that came up
    partial?:string[]  // Book ids whose content is only partially included (pruned or in progress)
    script?:string  // ISO 15924 script, Title Case, e.g. 'Hans', 'Hant' (omit if unambiguous)
    region?:string  // ISO 3166-1 alpha-2, uppercase, e.g. 'HK', 'TW' (if script alone is ambiguous)
}


export interface TranslationSourceMeta extends CommonSourceMeta<TransServiceId, TransFormat> {
    provenance?:string  // Short UI label of what it derives from, e.g. "ASV" (omit if original)
    description?:string  // English one-liner (max 100 chars, ideally <80) to help users choose
    description_local?:string  // Same but in the translation's own language (written by hand)
}

export interface GlossesSourceMeta extends CommonSourceMeta<GlossesServiceId, null> {
}

export interface NotesSourceMeta extends CommonSourceMeta<never, null> {
}


// A heading as kept in the committed source, with the English it was translated from
export interface SourceSectionHeading extends SectionHeading {
    english:string  // eng_bsb's heading at generation time (to detect stale translations)
}

// collector/src/data/section_headings/<id>.json (committed source of the published headings)
export interface SourceSectionHeadings extends SectionHeadingsLanguage {
    reference:string|null  // Translation whose names/terms were followed (null if none suitable)
    model:string|null  // Model that translated the headings (null for eng_bsb's own)
    generated:string  // ISO date of the latest (re)generation
    sections:Record<string, SourceSectionHeading[]>
}
