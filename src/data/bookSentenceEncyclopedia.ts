import type { BookPageData } from '../types/book';
import { ENCYCLOPEDIA_TOPICS_A, buildSentencePage } from './encyclopediaSentencesA';
import { ENCYCLOPEDIA_TOPICS_B } from './encyclopediaSentencesB';

export const BOOK_ENCYCLOPEDIA_PAGES: BookPageData[] = [
  ...ENCYCLOPEDIA_TOPICS_A,
  ...ENCYCLOPEDIA_TOPICS_B,
].map((topic, index) => buildSentencePage(topic, index));
