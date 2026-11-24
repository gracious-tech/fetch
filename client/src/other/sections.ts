import {books_ordered, PassageReference} from '@gracious.tech/bible-references'

import type {DistSectionData, DistSectionHeadings, SectionHeading, SectionStat}
    from '../assets/shared_types'


// A section's verse range within its book
interface VerseRange {
    start_chapter:number
    start_verse:number
    end_chapter:number
    end_verse:number
}


// A section stat with its book code attached (returned by whole-Bible lookups)
export interface LocatedSectionStat extends SectionStat {
    book:string
}


// A section heading with its book code attached (returned by whole-Bible lookups)
export interface LocatedSectionHeading extends SectionHeading {
    book:string
}


// How to sort the results of `get_sections()`
export type SectionSortBy = 'canonical'|'importance'|'popularity'|'importance+popularity'


// Options for `get_sections()`
export interface GetSectionsOptions {
    book?:string  // Limit to a single book (else the whole Bible)
    min_importance?:number  // Only include sections with importance >= this
    min_popularity?:number  // Only include sections with popularity >= this
    sort_by?:SectionSortBy  // Sort order (default "canonical")
}


// Lookups shared by resources that annotate the translation-independent sections
abstract class SectionLookups<T extends VerseRange> {

    // @internal
    _sections:Record<string, T[]>

    // @internal
    constructor(sections:Record<string, T[]>){
        this._sections = sections
    }

    // @internal Throw if a book id isn't a valid 3-letter lowercase code
    _ensure_book_valid(book:string){
        if (!books_ordered.includes(book)){
            throw new Error(`Book id "${book}" is not valid (should be 3 letters lowercase)`)
        }
    }

    // @internal Attach the book code to each of a book's sections
    _locate(book:string):(T & {book:string})[]{
        return (this._sections[book] ?? []).map(section => ({...section, book}))
    }

    // @internal Sections of one book (validated) or else the whole Bible, in canonical order
    _scope(book?:string):(T & {book:string})[]{
        if (book !== undefined){
            this._ensure_book_valid(book)
            return this._locate(book)
        }
        return books_ordered.flatMap(code => this._locate(code))
    }

    // @internal A section's range as a passage reference
    _ref(book:string, section:VerseRange):PassageReference{
        return new PassageReference({book, start_chapter: section.start_chapter,
            start_verse: section.start_verse, end_chapter: section.end_chapter,
            end_verse: section.end_verse})
    }

    // Get the section containing a specific verse (or undefined if none)
    get_for_verse(book:string, chapter:number, verse:number):(T & {book:string})|undefined{
        this._ensure_book_valid(book)
        return this._locate(book).find(section => this._ref(book, section).includes(chapter, verse))
    }

    // Get all sections that overlap a reference (a PassageReference or a reference string)
    // Strings are auto-parsed with English book names (e.g. "John 3:16", "Jonah 1").
    get_for_ref(ref:PassageReference|string):(T & {book:string})[]{
        const passage = typeof ref === 'string' ? PassageReference.from_string(ref) : ref
        if (!passage){
            throw new Error(`Could not parse reference "${ref as string}"`)
        }
        return this._locate(passage.book)
            .filter(section => this._ref(passage.book, section).overlaps(passage))
    }
}


// Access to translation-independent section importance/popularity stats
export class SectionData extends SectionLookups<SectionStat> {

    readonly model:string
    readonly generated:string

    // @internal
    constructor(data:DistSectionData){
        super(data.sections)
        this.model = data.model
        this.generated = data.generated
    }

    // Get sections (whole Bible, or a single book), optionally filtered and sorted
    get_sections(options:GetSectionsOptions={}):LocatedSectionStat[]{
        const {book, min_importance, min_popularity, sort_by = 'canonical'} = options

        let sections:LocatedSectionStat[] = this._scope(book)

        // Filter by minimum scores
        if (min_importance !== undefined){
            sections = sections.filter(section => section.importance >= min_importance)
        }
        if (min_popularity !== undefined){
            sections = sections.filter(section => section.popularity >= min_popularity)
        }

        // Sort by the chosen key, always tie-breaking canonically
        const score = (section:LocatedSectionStat) => {
            if (sort_by === 'importance'){
                return section.importance
            }
            if (sort_by === 'popularity'){
                return section.popularity
            }
            if (sort_by === 'importance+popularity'){
                return section.importance + section.popularity
            }
            return 0  // "canonical" — rely on the tie-breaker below
        }
        sections.sort((a, b) => score(b) - score(a) || this._canonical_cmp(a, b))

        return sections
    }

    // @internal Compare two located sections in canonical (book, chapter, verse) order
    _canonical_cmp(a:LocatedSectionStat, b:LocatedSectionStat):number{
        return books_ordered.indexOf(a.book) - books_ordered.indexOf(b.book)
            || a.start_chapter - b.start_chapter
            || a.start_verse - b.start_verse
    }
}


// The translation-independent sections headed in one language
export class SectionHeadings extends SectionLookups<SectionHeading> {

    readonly language:string
    readonly script:string|undefined

    // @internal
    constructor(data:DistSectionHeadings){
        super(data.sections)
        this.language = data.language
        this.script = data.script
    }

    // Get sections (whole Bible, or a single book) in canonical order
    get_sections(book?:string):LocatedSectionHeading[]{
        return this._scope(book)
    }
}
