const names: Record<string, string> = {
  Homework: 'Bài tập về nhà',
  'Final Exam': 'Thi cuối kỳ',
  'Weekly Check In Exam': 'Kiểm tra định kỳ',
};

/** Courses brought in from Open edX keep the English names of their grade parts. People read them in Vietnamese. */
export function gradingName(name: string) {
  return names[name] || name;
}
