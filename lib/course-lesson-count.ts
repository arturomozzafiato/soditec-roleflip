export const MAX_COURSE_LESSONS = 60;

export interface LessonCountRange {
  min: number;
  max: number;
}

export function isLessonCountRange(min: number, max: number): boolean {
  return Number.isInteger(min) && Number.isInteger(max) && min >= 1 && min <= max && max <= MAX_COURSE_LESSONS;
}
