export type EnrollmentTrack = 'audit' | 'honor' | 'verified' | 'professional';
export type CoursePacing = 'self' | 'instructor';
export type CourseRole = 'admin' | 'staff' | 'ora_ta';
export type ViewAsMode = 'staff' | 'learner' | 'specific';

export type ProblemKind =
  | 'multiple_choice'
  | 'checkbox_halves'
  | 'dropdown'
  | 'text_input'
  | 'numerical'
  | 'random_python'
  | 'drag_drop'
  | 'staff_graded';

export type UnitComponentType =
  | 'html'
  | 'pdf'
  | 'audio'
  | 'video'
  | 'roleflip'
  | 'problem'
  | 'coderunner'
  | 'ora'
  | 'library_block'
  | 'quiz_navigation'
  | 'exam_result'
  | 'zoom_lti'
  | 'scorm';

export interface ProblemData {
  kind: ProblemKind;
  locationId: string;
  weight: number;
  maxAttempts: number | null;
  showAnswer: 'always' | 'finished' | 'closed' | 'never';
  shuffleChoices?: boolean;
  fixedIndices?: number[];
  promptHtml: string;
  choices?: string[];
  correctIndex?: number;
  choiceExplanations?: string[];
  correctIndices?: number[];
  dropdownOptions?: { label: string; options: string[]; correct: string }[];
  expectedText?: string;
  caseSensitive?: boolean;
  expectedNumber?: number;
  tolerancePercent?: number;
  pythonTemplate?: string;
  explanation?: string;
  xmlSource?: string;
  sourceLibraryId?: string;
  sourceTags?: string[];
}

export interface CodeRunnerTestCase {
  name: string;
  input: string;
  output: string;
  compilerOptions?: string;
}

export interface CodeRunnerData {
  language: 'c' | 'cpp' | 'python' | 'java' | 'javascript';
  prompt: string;
  starterCode: string;
  solutionCode: string;
  weight: number;
  timeLimitSeconds: number;
  showTestCaseInfo: 'basic' | 'full' | 'none';
  testCases: CodeRunnerTestCase[];
}

export interface ORACriterion {
  id: string;
  name: string;
  prompt: string;
  options: { label: string; description: string; points: number }[];
}

export interface ORAData {
  prompt: string;
  allowFileUpload: boolean;
  steps: {
    practice: boolean;
    peer: boolean;
    peerMustGrade: number;
    peerGradeBy: number;
    self: boolean;
    staff: boolean;
  };
  dueDate?: string;
  showTopResponses: boolean;
  rubric: ORACriterion[];
}

export interface UnitComponent {
  id: string;
  type: UnitComponentType;
  title: string;
  html?: string;
  url?: string;
  roleflipLessonId?: string;
  problem?: ProblemData;
  coderunner?: CodeRunnerData;
  ora?: ORAData;
  libraryBlock?: {
    libraryId: string;
    mode: 'manual' | 'random_tags' | 'random_all';
    tags: string[];
    count: number;
    shuffle: boolean;
    selectedIds?: string[];
  };
  zoomLti?: {
    meetingUrl: string;
    instructorEmail: string;
    scheduleNote: string;
  };
  scormPackage?: string;
}

export interface CourseUnit {
  id: string;
  title: string;
  published: boolean;
  hideFromLearners: boolean;
  restrictedGroupIds: string[];
  components: UnitComponent[];
}

export interface CourseSubsection {
  id: string;
  title: string;
  gradingCategory: string | null;
  dueDate?: string;
  releaseDate?: string;
  hideFromLearners: boolean;
  prerequisiteSubsectionId?: string;
  prerequisiteMinCompletion?: number;
  timedExamMinutes?: number;
  lockSessionMinutes?: number;
  sebRequired?: boolean;
  assessmentVisibility: 'always' | 'never' | 'after_due';
  units: CourseUnit[];
}

export interface CourseSection {
  id: string;
  title: string;
  hideFromLearners: boolean;
  releaseDate?: string;
  subsections: CourseSubsection[];
}

export interface GradingCategory {
  id: string;
  name: string;
  shortLabel: string;
  weight: number;
  totalCount: number;
  dropCount: number;
}

export interface CourseUpdateItem {
  id: string;
  date: string;
  title: string;
  html: string;
}

export interface CourseCohort {
  id: string;
  name: string;
  assignmentType: 'manual' | 'random';
  associatedContentGroupId?: string;
  memberIds: string[];
}

export interface ContentGroup {
  id: string;
  name: string;
  kind: 'cohort' | 'track';
}

export interface CourseTeamMember {
  email: string;
  name: string;
  role: CourseRole;
}

export interface LMSCourse {
  id: string;
  org: string;
  number: string;
  run: string;
  title: string;
  shortDescription: string;
  overviewHtml: string;
  bannerUrl: string;
  bannerSource?: 'gemini' | 'imagegen';
  introVideoId: string;
  pacing: CoursePacing;
  startDate: string;
  endDate: string;
  enrollmentStart: string;
  enrollmentEnd: string;
  advertisedStart: string;
  invitationOnly: boolean;
  /** false = draft (e.g. AI-generated course awaiting review). Missing = published. */
  published?: boolean;
  /** Goes up with every save, so two open Studio tabs cannot silently overwrite each other. */
  revision?: number;
  enrollmentTracks: EnrollmentTrack[];
  gradingPolicy: {
    passCutoff: number;
    disableProgressGraph: boolean;
    categories: GradingCategory[];
  };
  advancedSettings: {
    advancedModules: string[];
    enableTimedExams: boolean;
    enablePrerequisites: boolean;
    maxAttempts: number | null;
    showAnswer: 'always' | 'finished' | 'closed' | 'never';
    randomization: 'always' | 'onreset' | 'per_student' | 'never';
    discussionBlackoutDates: { start: string; end: string }[];
    whitelistIps: string[];
    sebConfig: {
      enabled: boolean;
      alwaysAllowStaff: boolean;
      browserKey: string;
      configKey: string;
      whitelistPaths: string[];
      blacklistChapters: string[];
    };
    certificateDisplayBehavior: 'early_with_info' | 'end_of_course';
    certificateNameLong: string;
    certificateNameShort: string;
    certificateActive: boolean;
  };
  updates: CourseUpdateItem[];
  textbooks: { id: string; title: string; chapters: { title: string; url: string }[] }[];
  handoutsHtml: string;
  uploadedFiles: { name: string; studioUrl: string; webUrl: string; size: string; kind: string }[];
  cohorts: CourseCohort[];
  contentGroups: ContentGroup[];
  team: CourseTeamMember[];
  sections: CourseSection[];
}

export interface LibraryQuestion {
  id: string;
  title: string;
  tags: string[];
  type: 'problem' | 'html' | 'video';
  problem?: ProblemData;
  html?: string;
  updatedAt: string;
}

export interface QuestionLibrary {
  id: string;
  org: string;
  name: string;
  description: string;
  users: { email: string; role: 'read' | 'write' | 'admin' }[];
  questions: LibraryQuestion[];
}

export interface LMSEnrollment {
  courseId: string;
  studentId: string;
  studentName: string;
  email: string;
  track: EnrollmentTrack;
  cohortId: string | null;
  emailOptIn: boolean;
  enrolledAt: string;
  completedUnitIds: string[];
  bookmarkedUnitIds: string[];
  dueExtensions: Record<string, { newDueDate: string; reason: string }>;
  certificateIssuedAt: string | null;
}

export interface ProblemSubmissionRecord {
  courseId: string;
  studentId: string;
  componentId: string;
  locationId: string;
  subsectionId: string;
  answer: unknown;
  score: number;
  maxScore: number;
  attempts: number;
  submittedAt: string;
  /** Code and open questions have no automatic grading: they wait here for the lecturer. */
  needsGrading?: boolean;
  staffComment?: string;
  oraState?: {
    step: 'submit' | 'practice' | 'peer' | 'self' | 'staff' | 'done';
    responseText: string;
    attachmentName?: string;
    peerReviewsDone: number;
    staffScores?: Record<string, number>;
    staffComment?: string;
    cancelled?: boolean;
  };
}

export interface TimedExamAttempt {
  courseId: string;
  studentId: string;
  subsectionId: string;
  startedAt: string;
  finishedAt: string | null;
  allowanceMinutes: number;
  lockedSession: boolean;
  status: 'in_progress' | 'submitted' | 'timed_out' | 'reset';
}

export interface DiscussionPost {
  id: string;
  courseId: string;
  unitId: string | null;
  authorId: string;
  authorName: string;
  authorRole: 'student' | 'staff';
  title: string;
  body: string;
  createdAt: string;
  pinned?: boolean;
  replies: {
    id: string;
    authorName: string;
    authorRole: 'student' | 'staff';
    body: string;
    createdAt: string;
  }[];
}
