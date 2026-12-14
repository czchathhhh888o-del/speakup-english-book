import type { BookPageData } from '../types/book';
import { DICTIONARY_PAGES_AM, buildDictionaryPage } from './dictionaryEntriesAM';
import { DICTIONARY_PAGES_NZ, EXTRA_QUIZ_PAGES } from './dictionaryEntriesNZ';

export const BOOK_DICTIONARY_AND_IDIOMS_PAGES: BookPageData[] = [
  ...DICTIONARY_PAGES_AM.map(buildDictionaryPage),
  ...DICTIONARY_PAGES_NZ.map(buildDictionaryPage),
  ...EXTRA_QUIZ_PAGES,
];
