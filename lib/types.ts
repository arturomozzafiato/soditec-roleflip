export type Mode = 'teach' | 'trap' | 'apply';
export type Status = 'understood' | 'developing' | 'rephrase';
export type VideoSource = { kind: 'youtube' | 'mp4' | 'whiteboard'; src: string };
export type Segment = { start: number; end: number; text: string };
export type Slide = { at: number | null; text: string; page: number };
export type Checkpoint = {
  id: string;
  at: number;
  reviewStart: number;
  title: string;
  mode: Mode;
  prompt: string;
  note: string;
  choices?: string[];
  correctIndex?: number;
  choiceExplanations?: string[];
  explanation?: string;
  fallacy?: string;
};
export interface FeinBoardAnnotation {
  kind: 'circle' | 'underline' | 'highlight' | 'note';
  matchText?: string;
  targetIndex?: number;
  label?: string;
}

export interface FeinCoDrawSketch {
  id: string;
  trigger: 'help' | 'mistake';
  title: string;
  layout: WhiteboardLayout;
  steps: WhiteboardStep[];
  annotations?: FeinBoardAnnotation[];
}

export interface PrerequisiteBridge {
  concept: string;
  reason: string;
  lessonId: string;
  lessonTitle: string;
  courseId?: string;
  courseTitle?: string;
  startAt: number;
  endAt: number;
  snippet: string;
}

export type Evaluation = {
  audioTicket?: string;
  status: Status;
  feedback: string;
  evidence: string;
  engine: 'local' | 'gemini' | 'ollama';
  transcriptSimilarity?: number;
  roteSuspected?: boolean;
  deepeningAsked?: boolean;
  /** Nobody judged this answer: the AI did not reply. The learner moves on and the lecturer decides. */
  unmarked?: boolean;
  sketch?: FeinCoDrawSketch;
  prerequisite?: PrerequisiteBridge;
};
export type Turn = { checkpointId: string; answer: string; evaluation: Evaluation };
export interface StudentLesson {
  id: string;
  title: string;
  description: string;
  duration: number;
  video: VideoSource;
  checkpoints: Checkpoint[];
  courseId?: string;
  chapterTitle?: string;
  whiteboard?: WhiteboardScript;
  stepTimings?: { start: number; end: number }[];
  boardEnds?: number[];
}
export type SlideVisualType =
  | 'concept_diagram'
  | 'flowchart'
  | 'comparison_table'
  | 'code_walkthrough'
  | 'timeline'
  | 'formula_card';

export interface GeneratedSceneItem {
  label: string;
  detail: string;
}

export interface GeneratedScene {
  id: string;
  visualType: SlideVisualType;
  badge: string;
  heading: string;
  subtitle: string;
  narration: string;
  items: GeneratedSceneItem[];
  codeOrFormula?: string;
  takeaway: string;
}

export interface Lesson extends StudentLesson {
  segments: Segment[];
  slides: Slide[];
  published: boolean;
  updatedAt: string;
  revision: number;
  courseId?: string;
  chapterTitle?: string;
  voiceCode?: string;
  feinVoiceVersion?: string;
  generatedScenes?: GeneratedScene[];
  transcriptRenderedSignature?: string;
}

export type WhiteboardLayout =
  | 'notes'
  | 'flow'
  | 'compare'
  | 'code'
  | 'illustration'
  | 'graph'
  | 'diagram_graph';

export type WhiteboardContainerKind = 'basket' | 'cart' | 'set_oval' | 'venn' | 'box';

export type WhiteboardObjectIcon =
  | 'apple'
  | 'orange'
  | 'banana'
  | 'grape'
  | 'strawberry'
  | 'watermelon'
  | 'book'
  | 'ball'
  | 'star'
  | 'coin'
  | 'cube'
  | 'person'
  | 'laptop'
  | 'card'
  | 'flask'
  | 'gem';

export type WhiteboardCurveKind =
  | 'linear'
  | 'quadratic'
  | 'cubic'
  | 'sine'
  | 'cosine'
  | 'exp'
  | 'log'
  | 'sqrt'
  | 'hyperbola'
  | 'bell';

export type WhiteboardActionType =
  | 'write'
  | 'node'
  | 'left'
  | 'right'
  | 'code'
  | 'draw_container'
  | 'draw_item'
  | 'plot_axes'
  | 'plot_curve'
  | 'plot_point'
  | 'plot_bar'
  | 'graph_vertex'
  | 'graph_edge'
  | 'circle'
  | 'underline'
  | 'highlight'
  | 'note'
  | 'none';

export interface WhiteboardAction {
  type: WhiteboardActionType;
  text?: string;
  style?: 'heading' | 'bullet' | 'plain' | 'formula' | 'result';
  target?: number;
  containerKind?: WhiteboardContainerKind;
  icon?: WhiteboardObjectIcon;
  zone?: 'inside' | 'left' | 'intersection' | 'right' | 'outside';
  curve?: WhiteboardCurveKind;
  coord?: [number, number];
  value?: number;
  asVector?: boolean;
  from?: number;
  to?: number;
  directed?: boolean;
}

export interface WhiteboardStep {
  narration: string;
  action: WhiteboardAction;
}

export interface WhiteboardBoard {
  kind: 'theory' | 'example' | 'summary';
  title: string;
  layout: WhiteboardLayout;
  steps: WhiteboardStep[];
}

export interface WhiteboardScript {
  boards: WhiteboardBoard[];
}

export function computeTranscriptSignature(segments: Segment[]): string {
  return segments.map((s) => s.text.replace(/\s+/g, ' ').trim()).join('\n||\n');
}
export type TeacherReview = { status: Status; note: string };
export interface PersonalReportSummary {
  /** null while nobody has judged any answer: there is no score to show yet. */
  masteryScore: number | null;
  activeRecallLevel: 'deep' | 'solid' | 'needs_review';
  totalTurns: number;
  roteFlagsCount: number;
  deepeningResolvedCount: number;
  aiTakeaway: string;
  sentToTeacherAt: string;
}
export interface StudentSession {
  id: string;
  lessonId: string;
  name: string;
  userId?: string;
  userEmail?: string;
  turns: Turn[];
  completed: string[];
  lastPositionSec?: number;
  finishedAt: string | null;
  reviews?: Record<string, TeacherReview>;
  personalReport?: PersonalReportSummary;
}
export const modeNames: Record<Mode, string> = {
  teach: 'Đổi vai đứng lớp',
  trap: 'Soi bẫy lập luận',
  apply: 'Bài toán ngắn',
};
export const statusNames: Record<Status, string> = {
  understood: 'Đã giải thích được',
  developing: 'Cần củng cố',
  rephrase: 'Cần diễn đạt lại',
};
export const unmarkedName = 'Chờ giảng viên chấm';
/** How many answers let the learner move on without anyone having judged them. */
export function waitingCount(session: Pick<StudentSession, 'completed' | 'turns' | 'reviews'>): number {
  return session.completed.filter(
    (id) => !session.reviews?.[id]?.status && session.turns.findLast((t) => t.checkpointId === id)?.evaluation.unmarked,
  ).length;
}
/** The share of the lesson a learner has shown they understand, or null when nobody has judged an answer yet. */
export function masteryOf(session: StudentSession, checkpointCount: number): number | null {
  if (session.personalReport) return session.personalReport.masteryScore;
  const waiting = waitingCount(session);
  if (waiting && waiting === session.completed.length) return null;
  return Math.round(((session.completed.length - waiting) / Math.max(1, checkpointCount - waiting)) * 100);
}
export function stamp(seconds: number) {
  const n = Math.max(0, Math.floor(seconds || 0));
  return [Math.floor(n / 60), n % 60].map((x) => String(x).padStart(2, '0')).join(':');
}
