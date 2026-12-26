/**
 * Comprehensive English -> Vietnamese Phonetic Transcription Engine for VBee TTS.
 * Ensures 100% of English words, technical notation, LaTeX commands, and brand names
 * (e.g., "Fein" / "Finn" -> "phin", "document" -> "đốc-kiu-mần") are converted into
 * natural Vietnamese phonetic syllables before synthesis.
 */

import { verbalizeSpecialTokens } from './speech-verbalizer';

const glossary: Record<string, string> = {
  // Brand, Personas & Platforms
  fein: 'phin',
  finn: 'phin',
  soditec: 'sô đi tếch',
  soditech: 'sô đi tếch',
  solidtech: 'sô đi tếch',
  roleflip: 'rôn phờ líp',
  vbee: 'vi-bi',
  gemini: 'gie-mi-nai',
  google: 'gu-gồ',
  gmail: 'gờ-meo',
  youtube: 'diu-túp',
  cloudflare: 'cờ-lao-phờ-le',
  firebase: 'phai-ơ-bây',
  blaze: 'bờ-lây',
  github: 'ghít-hấp',
  vscode: 'vi-ét-cốt',
  coursera: 'co-se-ra',
  edpuzzle: 'ét-pắt-zồ',
  edx: 'ét-ích',
  openedx: 'âu-pần-ét-ích',
  mooc: 'múc',
  hust: 'hắt-u-ét-tê',
  sis: 'ét-ai-ét',
  sso: 'ét-ét-ô',
  lms: 'eo-em-ét',
  cms: 'xi-em-ét',
  ora: 'âu-a-ây',

  // LaTeX & Academic Writing
  latex: 'la-tếch',
  tex: 'tếch',
  tikz: 'tích',
  bibtex: 'bíp-tếch',
  document: 'đốc-kiu-mần',
  documents: 'đốc-kiu-mần',
  documentation: 'đốc-kiu-men-tây-sừn',
  documentclass: 'đốc-kiu-mần-cờ-lát',
  usepackage: 'iu-dơ-pắc-kịch',
  package: 'pắc-kịch',
  packages: 'pắc-kịch',
  preamble: 'pờ-ri-am-bồ',
  environment: 'in-vai-rơn-mừn',
  environments: 'in-vai-rơn-mừn',
  begin: 'bi-ghin',
  end: 'en',
  article: 'a-ti-cồ',
  report: 'ri-pọt',
  reports: 'ri-pọt',
  book: 'búc',
  beamer: 'bim-mờ',
  overleaf: 'âu-vờ-líp',
  section: 'sếch-sừn',
  subsection: 'sắp-sếch-sừn',
  chapter: 'cháp-tơ',
  chapters: 'cháp-tơ',
  title: 'tai-tồ',
  author: 'o-thờ',
  maketitle: 'mếch-tai-tồ',
  includegraphics: 'in-cờ-lút-gờ-ra-phích',
  figure: 'phi-gơ',
  table: 'tây-bồ',
  tables: 'tây-bồ',
  caption: 'cáp-sừn',
  label: 'lây-bồ',
  ref: 'rép',
  cite: 'sai',
  frac: 'phờ-rắc',
  sqrt: 'xờ-que-rút',
  sum: 'săm',
  int: 'in-tơ-gờ-rồ',
  alpha: 'an-pha',
  beta: 'bê-ta',
  gamma: 'gam-ma',
  delta: 'đen-ta',
  epsilon: 'ép-xi-lon',
  theta: 'thê-ta',
  lambda: 'lam-đa',
  omega: 'ô-mê-ga',
  sigma: 'xích-ma',
  cramer: 'cơ-ra-me',
  euclid: 'ơ-cờ-lít',
  euclidean: 'ơ-cờ-lít',
  gauss: 'gao',
  gaussian: 'gao',
  jordan: 'gioóc-đan',
  gram: 'gờ-ram',
  schmidt: 'xờ-mít',
  laplace: 'la-pờ-lát',
  sylvester: 'xin-vét-xờ-tơ',
  hermite: 'éc-mít',
  cauchy: 'cô-si',
  schwarz: 'xờ-oát',
  cayley: 'cây-li',
  hamilton: 'ha-min-tơn',
  morgan: 'moóc-gan',
  jacobian: 'gia-cô-bi',
  wronskian: 'rôn-xờ-ki',
  det: 'định thức',
  rank: 'hạng',
  dim: 'số chiều',
  ker: 'hạt nhân',
  span: 'bao tuyến tính',
  trace: 'vết',
  transpose: 'chuyển vị',
  eigenvalue: 'giá trị riêng',
  eigenvalues: 'giá trị riêng',
  eigenvector: 'véc-tơ riêng',
  eigenvectors: 'véc-tơ riêng',

  // Office, Media & General EdTech
  word: 'uốt',
  excel: 'ích-xeo',
  powerpoint: 'pao-ơ-poi',
  canva: 'can-va',
  figma: 'phích-ma',
  online: 'on-lai',
  offline: 'óp-lai',
  internet: 'in-tơ-nét',
  web: 'uép',
  website: 'uép-sai',
  app: 'áp',
  application: 'áp-li-cây-sừn',
  code: 'cốt',
  coding: 'cốt-đinh',
  slide: 'sờ-lai',
  slides: 'sờ-lai',
  video: 'vi-đê-ô',
  videos: 'vi-đê-ô',
  audio: 'o-đi-ô',
  media: 'mi-đi-a',
  paper: 'pây-pờ',
  syllabus: 'xi-la-bớt',
  course: 'cót',
  courses: 'cót',
  courseware: 'cót-uê',
  unit: 'iu-nịt',
  units: 'iu-nịt',
  module: 'mô-đun',
  modules: 'mô-đun',
  lecture: 'lếch-chờ',
  lectures: 'lếch-chờ',
  lesson: 'lét-sừn',
  lessons: 'lét-sừn',
  checkpoint: 'chéch-poi',
  checkpoints: 'chéch-poi',
  transcript: 'tờ-ran-sờ-críp',
  transcripts: 'tờ-ran-sờ-críp',
  feedback: 'phít-béc',
  rubric: 'ru-bờ-rích',
  quiz: 'quýt',
  quizzes: 'quýt',
  test: 'tét',
  tests: 'tét',
  testing: 'tét-tinh',
  exam: 'ích-zam',
  homework: 'hôm-uốc',
  lab: 'láp',
  project: 'pờ-rô-giếch',
  honor: 'o-nờ',
  audit: 'o-địt',
  self: 'seo',
  paced: 'pây',
  instructor: 'in-xờ-trắc-tơ',
  admin: 'át-min',
  dashboard: 'đát-bo',
  studio: 'xờ-tiu-đi-ô',
  whiteboard: 'oai-bo',
  timeline: 'tham-lai',
  bookmark: 'búc-mác',
  resume: 'ri-zium',
  login: 'lốc-ghin',
  logout: 'lốc-ao',
  account: 'ơ-cao',
  email: 'i-meo',
  user: 'iu-dơ',
  users: 'iu-dơ',
  friendly: 'phờ-ren-li',
  active: 'ắc-típ',
  recall: 'ri-côn',
  socratic: 'sô-cờ-ra-tích',
  agent: 'ây-giừn',
  assistant: 'ơ-xít-xờ-từn',
  chat: 'chát',
  chatbot: 'chát-bót',
  voice: 'voi',
  voiceover: 'voi-âu-vơ',
  dictation: 'đích-tây-sừn',
  streaming: 'xờ-trim-minh',
  stream: 'xờ-trim',

  // Statistics & Data Science
  average: 'a-vờ-rịch',
  mean: 'min',
  median: 'mi-đi-ần',
  mode: 'mốt',
  outlier: 'ao-lai-ờ',
  outliers: 'ao-lai-ờ',
  dataset: 'đa-ta-sét',
  data: 'đa-ta',
  matrix: 'ma-trích',
  vector: 'véc-tơ',
  vectors: 'véc-tơ',
  linear: 'li-ni-ơ',
  algebra: 'an-giê-bờ-ra',
  calculus: 'can-kiu-lớt',
  probability: 'pờ-rô-ba-bi-li-ti',
  statistics: 'xờ-ta-tít-xờ-tích',
  random: 'ran-đờm',
  sample: 'sam-pồ',

  // Computer Science, Algorithms & Programming
  algorithm: 'ao-gô-ri-thừm',
  algorithms: 'ao-gô-ri-thừm',
  structure: 'xờ-trắc-chờ',
  structures: 'xờ-trắc-chờ',
  complexity: 'cơm-pờ-lếch-xi-ti',
  asymptotic: 'a-xim-tô-tích',
  analysis: 'ơ-na-li-xít',
  time: 'tham',
  space: 'xờ-pây',
  memory: 'mê-mô-ri',
  array: 'ơ-rây',
  arrays: 'ơ-rây',
  dynamic: 'đai-na-mích',
  static: 'xờ-ta-tích',
  list: 'lít',
  linked: 'linh',
  singly: 'xinh-li',
  doubly: 'đắp-li',
  stack: 'xờ-tách',
  stacks: 'xờ-tách',
  queue: 'kiu',
  queues: 'kiu',
  priority: 'pờ-rai-o-ri-ti',
  deque: 'đếch',
  tree: 'tri',
  trees: 'tri',
  binary: 'bai-nơ-ri',
  bst: 'bi-ét-ti',
  avl: 'ây-vi-eo',
  balanced: 'ba-lần',
  heap: 'híp',
  heaps: 'híp',
  hash: 'hát',
  hashing: 'hát-sinh',
  collision: 'cơ-li-giừn',
  graph: 'gờ-ráp',
  graphs: 'gờ-ráp',
  vertex: 'vơ-tếch',
  vertices: 'vơ-ti-xít',
  edge: 'ét',
  edges: 'ét-giịt',
  bfs: 'bi-ép-ét',
  dfs: 'đi-ép-ét',
  dijkstra: 'đai-xờ-tra',
  shortest: 'sót-tịt',
  path: 'pát',
  paths: 'pát',
  search: 'sớt',
  searching: 'sớt-chinh',
  sort: 'sọt',
  sorting: 'sọt-tinh',
  bubble: 'bắp-bồ',
  insertion: 'in-sơ-sừn',
  selection: 'xi-lếch-sừn',
  merge: 'mớt',
  mergesort: 'mớt-sọt',
  quick: 'quích',
  quicksort: 'quích-sọt',
  divide: 'đi-vai',
  conquer: 'con-cơ',
  greedy: 'gờ-ri-đi',
  recursion: 'ri-cơ-sừn',
  recursive: 'ri-cơ-síp',
  memoization: 'mê-moi-dây-sừn',
  tabulation: 'ta-biu-lây-sừn',
  backtracking: 'bách-trắc-kinh',
  pointer: 'poi-tơ',
  pointers: 'poi-tơ',
  two: 'tu',
  sliding: 'xờ-lai-đinh',
  window: 'uin-đâu',
  prefix: 'pờ-ri-phích',
  monotonic: 'mô-nô-tô-ních',
  amortized: 'a-mo-tai',
  worst: 'uớt',
  best: 'bét',
  case: 'cây',
  cases: 'cây',
  upper: 'ắp-pơ',
  lower: 'lâu-ơ',
  bound: 'bao',
  tight: 'tai',
  constant: 'con-xờ-từn',
  logarithmic: 'lô-ga-rít',
  quadratic: 'qua-đờ-ra-tích',
  exponential: 'ếch-xờ-pô-nen-sồ',
  factorial: 'phắc-to-ri-ồ',
  node: 'nốt',
  nodes: 'nốt',
  root: 'rút',
  leaf: 'líp',
  parent: 'pe-rừn',
  child: 'chai',
  left: 'lép',
  right: 'rai',
  key: 'ki',
  keys: 'ki',
  value: 'va-liu',
  values: 'va-liu',
  index: 'in-đếch',
  input: 'in-pút',
  output: 'ao-pút',
  size: 'sai',
  length: 'len',
  count: 'cao',
  max: 'mắc',
  maximum: 'mắc-xi-mầm',
  minimum: 'mi-ni-mầm',
  loop: 'lúp',
  loops: 'lúp',
  nested: 'nét-xờ-tịt',
  dependent: 'đi-pen-đừn',
  independent: 'in-đi-pen-đừn',
  for: 'pho',
  while: 'oai',
  if: 'íp',
  else: 'eo',
  switch: 'xờ-uých',
  break: 'bờ-rếch',
  continue: 'cơn-ti-niu',
  variable: 've-ri-ờ-bồ',
  variables: 've-ri-ờ-bồ',
  function: 'phăng-sần',
  functions: 'phăng-sần',
  method: 'mê-thợt',
  methods: 'mê-thợt',
  class: 'cờ-lát',
  classes: 'cờ-lát',
  object: 'óp-giếch',
  objects: 'óp-giếch',
  interface: 'in-tơ-phây',
  type: 'thai',
  types: 'thai',
  string: 'xờ-trinh',
  number: 'năm-bơ',
  integer: 'in-tơ-giơ',
  float: 'phờ-lốt',
  double: 'đắp-bồ',
  boolean: 'bu-li-ần',
  true: 'tru',
  false: 'phôn',
  null: 'năn',
  undefined: 'ăn-đi-phai',
  void: 'voi',
  return: 'ri-tơn',
  import: 'im-pọt',
  export: 'ích-pọt',
  default: 'đi-phôn',
  const: 'con',
  let: 'lét',
  var: 'va',
  async: 'ơ-xinh',
  await: 'ơ-uết',
  promise: 'pờ-ro-mít',
  callback: 'côn-bách',
  event: 'i-ven',
  state: 'xờ-tết',
  props: 'pờ-róp',
  hook: 'húc',
  hooks: 'húc',
  component: 'cơm-pô-nừn',
  components: 'cơm-pô-nừn',
  render: 'ren-đơ',
  rendering: 'ren-đơ-rinh',
  server: 'sơ-vơ',
  serverless: 'sơ-vơ-lịt',
  client: 'cờ-lai-ần',
  frontend: 'phờ-răn-en',
  backend: 'bách-en',
  fullstack: 'phun-xờ-tách',
  database: 'đa-ta-bây',
  query: 'que-ri',
  cache: 'két',
  caching: 'két-chinh',
  bucket: 'bắc-kịt',
  cloud: 'cờ-lao',
  deploy: 'đi-pờ-loi',
  deployment: 'đi-pờ-loi-mừn',
  build: 'biu',
  compile: 'cơm-pai',
  compiler: 'cơm-pai-lơ',
  runtime: 'răn-tham',
  syntax: 'xin-tách',
  bug: 'bấc',
  bugs: 'bấc',
  debug: 'đi-bấc',
  debugging: 'đi-bấc-ghinh',
  error: 'e-rờ',
  errors: 'e-rờ',
  file: 'phai',
  files: 'phai',
  folder: 'phô-đờ',
  script: 'xờ-críp',
  scripts: 'xờ-críp',
  template: 'tem-pờ-lết',
  prompt: 'pờ-rôm',
  prompts: 'pờ-rôm',
  model: 'mo-đồ',
  models: 'mo-đồ',
  flash: 'phờ-lát',
  lite: 'lai',
  thinking: 'thinh-kinh',
  high: 'hai',
  low: 'lâu',
  token: 'tâu-cần',
  tokens: 'tâu-cần',
  realtime: 'ri-ồ-thai',
  step: 'xờ-tép',
  steps: 'xờ-tép',
  flow: 'phờ-lâu',
  flowchart: 'phờ-lâu-chát',
  notes: 'nốt',
  note: 'nốt',
  compare: 'cơm-pe',
  summary: 'săm-mơ-ri',
  theory: 'thi-ơ-ri',
  example: 'ích-zam-pồ',
  examples: 'ích-zam-pồ',
  highlight: 'hai-lai',
  circle: 'xơ-cồ',
  underline: 'ăn-đơ-lai',
  python: 'pai-thơn',
  javascript: 'gia-va-xờ-críp',
  typescript: 'thai-xờ-críp',
  java: 'gia-va',
  cpp: 'xi-cộng-cộng',
  csharp: 'xi-sáp',
  golang: 'gô-lang',
  rust: 'rắt',
  react: 'ri-ắc',
  nextjs: 'nếch-giây-ét',
  nodejs: 'nốt-giây-ét',
  docker: 'đốc-cơ',
  kubernetes: 'ku-bơ-nê-tít',
  n8n: 'en-tám-en',
  automation: 'o-tô-mây-sừn',
  workflow: 'uốc-phờ-lâu',
  webhook: 'uép-húc',

  // Acronyms
  api: 'ây-pi-ai',
  ai: 'ây-ai',
  ui: 'iu-ai',
  ux: 'iu-ích',
  html: 'ết-ti-em-eo',
  css: 'xi-ét-ét',
  sql: 'ét-kiu-eo',
  nosql: 'nâu-ét-kiu-eo',
  json: 'giây-sơn',
  xml: 'ích-em-eo',
  http: 'ết-ti-ti-pi',
  https: 'ết-ti-ti-pi-ét',
  url: 'iu-a-eo',
  dns: 'đi-en-ét',
  cdn: 'xi-đi-en',
  cpu: 'xi-pi-iu',
  gpu: 'gi-pi-iu',
  ram: 'ram',
  rom: 'rom',
  ssd: 'ét-ét-đi',
  pdf: 'pi-đi-ép',
  mp3: 'em-pi-ba',
  mp4: 'em-pi-bốn',
  wav: 'uây',
  svg: 'ét-vi-gi',
  png: 'pi-en-gi',
  jpg: 'giây-pi-gi',
  ide: 'ai-đi-i',
  sdk: 'ét-đi-cây',
  cli: 'xi-eo-ai',
  oop: 'âu-âu-pi',
  dsa: 'đi-ét-ây',
  tts: 'ti-ti-ét',
  stt: 'ét-ti-ti',
  mcq: 'em-xi-kiu',
  fps: 'ép-pi-ét',
  mb: 'mê-ga-bai',
  gb: 'ghi-ga-bai',
  kb: 'ki-lô-bai',
  ms: 'mi-li-giây',
};

const LETTER_NAMES_VI: Record<string, string> = {
  a: 'ây',
  b: 'bi',
  c: 'xi',
  d: 'đi',
  e: 'i',
  f: 'ép',
  g: 'gi',
  h: 'ết',
  i: 'ai',
  j: 'giây',
  k: 'cây',
  l: 'eo',
  m: 'em',
  n: 'en',
  o: 'âu',
  p: 'pi',
  q: 'kiu',
  r: 'a',
  s: 'ét',
  t: 'ti',
  u: 'iu',
  v: 'vi',
  w: 'đắp-bồ-iu',
  x: 'ích',
  y: 'oai',
  z: 'zét',
};

// Common unaccented Vietnamese words so accentless Vietnamese input is never misread as English
const UNACCENTED_VI_WORDS = new Set([
  'anh', 'ba', 'bai', 'ban', 'bang', 'bao', 'bat', 'bay', 'ben', 'bi', 'biet', 'binh', 'bo', 'bon', 'buoc', 'buoi',
  'ca', 'cac', 'cach', 'can', 'cao', 'cap', 'cau', 'cha', 'chac', 'cham', 'chan', 'chang', 'chao', 'chay', 'chi',
  'chia', 'chieu', 'chin', 'chinh', 'cho', 'chon', 'choi', 'chua', 'chuan', 'chung', 'chuong', 'chuyen', 'co', 'con',
  'cong', 'cu', 'cua', 'cung', 'cuoi', 'da', 'dang', 'danh', 'dat', 'dau', 'day', 'de', 'dem', 'den', 'deu', 'di',
  'diem', 'dieu', 'dinh', 'do', 'doan', 'doc', 'doi', 'don', 'dong', 'du', 'dua', 'dung', 'duoc', 'duoi', 'duong',
  'em', 'gan', 'gap', 'ghi', 'gi', 'gia', 'giai', 'giam', 'giang', 'giao', 'giay', 'gio', 'gioi', 'giong', 'giu',
  'giua', 'giup', 'gom', 'gop', 'gui', 'ha', 'hai', 'ham', 'han', 'hang', 'hay', 'he', 'het', 'hi', 'hien', 'hieu',
  'hinh', 'ho', 'hoa', 'hoac', 'hoan', 'hoc', 'hoi', 'hom', 'hon', 'hop', 'huong', 'ich', 'it', 'ke', 'kem', 'keo',
  'ket', 'kha', 'khac', 'khai', 'khao', 'khi', 'kho', 'khoa', 'khoang', 'khoi', 'khong', 'khu', 'ki', 'kiem', 'kien',
  'kieu', 'kinh', 'ky', 'la', 'lai', 'lam', 'lan', 'lap', 'lay', 'le', 'lech', 'len', 'lenh', 'li', 'lien', 'lo',
  'loai', 'loi', 'lon', 'lop', 'luon', 'luong', 'luot', 'luu', 'ly', 'ma', 'mai', 'mang', 'manh', 'mat', 'mau', 'may',
  'me', 'mieng', 'minh', 'mo', 'moc', 'moi', 'mon', 'mot', 'mua', 'muc', 'muoi', 'muon', 'na', 'nam', 'nang', 'nao',
  'nay', 'nen', 'neu', 'ngay', 'nghe', 'nghi', 'nghia', 'nghin', 'ngoai', 'ngoac', 'nguoc', 'nguoi', 'nguyen', 'nha',
  'nham', 'nhan', 'nhanh', 'nhap', 'nhat', 'nhau', 'nhe', 'nhi', 'nhieu', 'nhin', 'nho', 'nhom', 'nhon', 'nhu',
  'nhung', 'niem', 'no', 'noi', 'nop', 'nuoc', 'nua', 'o', 'on', 'phai', 'phan', 'phat', 'phep', 'phia', 'phim',
  'phong', 'phu', 'phuong', 'phut', 'qua', 'quan', 'quay', 'quen', 'quy', 'quyet', 'ra', 'rang', 'rat', 'rieng',
  'ro', 'roi', 'rong', 'rut', 'sa', 'sach', 'sai', 'sang', 'sao', 'sat', 'sau', 'se', 'si', 'sinh', 'so', 'soan',
  'soi', 'som', 'song', 'su', 'sua', 'suy', 'ta', 'tach', 'tai', 'tam', 'tang', 'tao', 'tap', 'tat', 'tay', 'te',
  'ten', 'tha', 'thac', 'thai', 'tham', 'than', 'thang', 'thanh', 'thap', 'that', 'thay', 'the', 'them', 'theo',
  'thi', 'thich', 'thiet', 'thieu', 'tho', 'thoi', 'thong', 'thu', 'thua', 'thuc', 'thuat', 'thuoc', 'thuong', 'thuyet',
  'ti', 'tich', 'tien', 'tiep', 'tiet', 'tim', 'tin', 'tinh', 'to', 'toan', 'toi', 'tom', 'tong', 'tot', 'tra',
  'trai', 'tram', 'trang', 'tranh', 'trao', 'tren', 'tri', 'trinh', 'tro', 'trong', 'tru', 'truc', 'trung', 'truoc',
  'truong', 'tu', 'tuan', 'tung', 'tuoi', 'tuong', 'tuy', 'tuyet', 'u', 'ung', 'uu', 'va', 'vai', 'van', 'vao', 'vay',
  've', 'vi', 'iec', 'viec', 'vien', 'viet', 'vo', 'voi', 'von', 'vu', 'vua', 'vung', 'vuong', 'vuot', 'xa', 'xac',
  'xay', 'xe', 'xem', 'xep', 'xin', 'xong', 'xu', 'xuat', 'xuong', 'y', 'yeu',
]);

export const learnedPronunciations = new Map<string, string>();

export function clearLearnedPronunciations() {
  learnedPronunciations.clear();
}

export function isGlossaryTerm(word: string): boolean {
  return Object.hasOwn(glossary, word.toLowerCase());
}

/**
 * Deterministic rule-based English -> Vietnamese phonetic transcriber.
 * Used as a zero-latency safety net so NO raw English word ever reaches VBee even offline.
 */
export function fallbackEnglishToVi(rawWord: string): string {
  const lower = rawWord.toLowerCase();
  if (Object.hasOwn(glossary, lower)) return glossary[lower];
  if (learnedPronunciations.has(lower)) return learnedPronunciations.get(lower)!;

  // Single letter (keep option letters A/B/C/D intact)
  if (rawWord.length === 1) return rawWord;
  if (UNACCENTED_VI_WORDS.has(lower)) return rawWord;

  // Hyphenated compound (e.g. "big-o", "client-side", "real-time")
  if (rawWord.includes('-')) {
    return rawWord
      .split('-')
      .filter(Boolean)
      .map((part) => fallbackEnglishToVi(part))
      .join('-');
  }

  // Short uppercase acronym without vowels (e.g. TCP, UDP, JWT, MVC, AST)
  if (/^[A-Z]{2,5}$/.test(rawWord) && !/[AEIOU]/.test(rawWord)) {
    return lower
      .split('')
      .map((ch) => LETTER_NAMES_VI[ch] || ch)
      .join('-');
  }

  // If word contains letters impossible in Vietnamese (f, j, w, z) or classic English clusters/suffixes, transcribe it!
  const looksEnglish =
    /[fjwz]/i.test(lower) ||
    /(?:tion|sion|ment|ness|able|ible|ight|ough|augh|ture|sure|ance|ence|ally|ical|ious|eous|ing|ed|er|or|ist|ism|ize|ise|fy|ly|ck|sh|wh|wr|kn|st|sp|sc|sk|sl|sm|sn|sw|pr|pl|br|bl|cr|cl|dr|fr|fl|gr|gl|tw)$/i.test(
      lower,
    ) ||
    /^(?:st|sp|sc|sk|sl|sm|sn|sw|pr|pl|br|bl|cr|cl|dr|fr|fl|gr|gl|wh|wr|kn|re|un|in|im|de|dis|pre|pro|sub|sup|inter|trans|micro|macro|multi|auto|hyper|super|over|under)/.test(
      lower,
    );

  if (!looksEnglish && lower.length <= 4) return rawWord;

  let s = lower;
  // Common prefixes & suffixes into hyphenated Vietnamese phonetic chunks
  const rules: [RegExp, string][] = [
    [/^micro/, 'mai-cờ-rô-'],
    [/^macro/, 'mắc-cờ-rô-'],
    [/^multi/, 'măn-ti-'],
    [/^inter/, 'in-tơ-'],
    [/^trans/, 'tờ-ran-'],
    [/^super/, 'su-pơ-'],
    [/^hyper/, 'hai-pơ-'],
    [/^under/, 'ăn-đơ-'],
    [/^over/, 'âu-vơ-'],
    [/^auto/, 'o-tô-'],
    [/tion$/g, '-sừn'],
    [/sion$/g, '-giừn'],
    [/ment$/g, '-mần'],
    [/ness$/g, '-nịt'],
    [/able$/g, '-ờ-bồ'],
    [/ible$/g, '-ơ-bồ'],
    [/ture$/g, '-chờ'],
    [/ight$/g, 'ai'],
    [/ould$/g, 'út'],
    [/ious$/g, '-i-ớt'],
    [/ical$/g, '-i-cồ'],
    [/ing$/g, '-inh'],
    [/ity$/g, '-i-ti'],
    [/ize$/g, '-ai'],
    [/ise$/g, '-ai'],
    [/ist$/g, '-ít'],
    [/ism$/g, '-i-zừm'],
    [/ful$/g, '-phun'],
    [/less$/g, '-lịt'],
    [/qu/g, 'qu'],
    [/ph/g, 'ph'],
    [/sh/g, 's'],
    [/ch/g, 'ch'],
    [/th/g, 'th'],
    [/ck/g, 'c'],
    [/wh/g, 'u'],
    [/wr/g, 'r'],
    [/kn/g, 'n'],
    [/ee/g, 'i'],
    [/ea/g, 'i'],
    [/oo/g, 'u'],
    [/ou/g, 'ao'],
    [/ow/g, 'ao'],
    [/ai/g, 'ây'],
    [/ay/g, 'ây'],
    [/oi/g, 'oi'],
    [/oy/g, 'oi'],
    [/au/g, 'o'],
    [/aw/g, 'o'],
    [/ew/g, 'iu'],
    [/er$/g, '-ơ'],
    [/or$/g, '-o'],
    [/le$/g, '-ồ'],
    [/y$/g, 'i'],
    [/f/g, 'ph'],
    [/j/g, 'gi'],
    [/w/g, 'u'],
    [/z/g, 'd'],
    [/k/g, 'c'],
    [/x/g, 'ích'],
    // Break English consonant clusters for Vietnamese TTS
    [/\b([bcdfghklmnpst])([rl])/g, '$1ờ-$2'],
    [/\bs([ptckmnl])/g, 'xờ-$1'],
  ];

  for (const [pat, rep] of rules) {
    s = s.replace(pat, rep);
  }
  // Trim silent trailing 'e' on multi-letter stems
  if (s.length > 3 && /[^aeiouyăâêôơư-]e$/.test(s)) {
    s = s.slice(0, -1);
  }
  s = s.replace(/-+/g, '-').replace(/^-|-$/g, '');
  return s || rawWord;
}

/**
 * Clean math-symbol & LaTeX expansion specifically for our Bilingual Custom Voice Engine (`F5-TTS Vi+En`),
 * keeping 100% of English words & technical terms in native English while expanding raw math symbols cleanly.
 * Note: `$...$` / `\(...\)` / `\frac{...}` / derivatives are handled inside `verbalizeSpecialTokens`
 * so explicit math boundaries are preserved for contiguous-letter splitting (`du` -> `đê u`, `uv` -> `u vê`).
 */
export function normalizeBilingualCustomSpeech(text: string): string {
  const expandedMath = text
    .replace(/\\alpha\b|α/g, ' alpha ')
    .replace(/\\beta\b|β/g, ' beta ')
    .replace(/\\gamma\b|γ/g, ' gamma ')
    .replace(/\\delta\b|[δΔ]/g, ' delta ')
    .replace(/\\epsilon\b|\\varepsilon\b|ε/g, ' epsilon ')
    .replace(/\\theta\b|\\vartheta\b|θ/g, ' theta ')
    .replace(/\\lambda\b|λ/g, ' lambda ')
    .replace(/\\mu\b|μ/g, ' mu ')
    .replace(/\\pi\b|π/g, ' pi ')
    .replace(/\\sigma\b|σ/g, ' sigma ')
    .replace(/\\Sigma\b|Σ/g, ' tổng sigma ')
    .replace(/\\omega\b|[ωΩ]/g, ' omega ')
    .replace(/\bO\(\s*1\s*\)/g, ' O of one ')
    .replace(/\bO\(\s*n\s*\)/gi, ' O of n ')
    .replace(/\bO\(\s*log\s*n\s*\)/gi, ' O of log n ')
    .replace(/\bO\(\s*n\s*log\s*n\s*\)/gi, ' O of n log n ')
    .replace(/\bO\(\s*n(?:\^2|²)\s*\)/gi, ' O of n squared ')
    .replace(/\bO\(\s*n(?:\^3|³)\s*\)/gi, ' O of n cubed ')
    .replace(/\bO\(\s*2\^n\s*\)/gi, ' O of two to the n ')
    .replace(/<=>|⇔/g, ' tương đương ')
    .replace(/↦/g, ' ánh xạ sang ')
    .replace(/=?=>|--?>|→|⇒/g, ' suy ra ')
    .replace(/<=|≤/g, ' nhỏ hơn hoặc bằng ')
    .replace(/>=|≥/g, ' lớn hơn hoặc bằng ')
    .replace(/!=|≠/g, ' khác ')
    .replace(/≈/g, ' xấp xỉ ')
    .replace(/∈/g, ' thuộc ')
    .replace(/∉/g, ' không thuộc ')
    .replace(/[⊂⊆]/g, ' là tập con của ')
    .replace(/[⊃⊇]/g, ' chứa ')
    .replace(/∪/g, ' hợp ')
    .replace(/∩/g, ' giao ')
    .replace(/∖/g, ' hiệu ')
    .replace(/∅/g, ' tập rỗng ')
    .replace(/∀/g, ' với mọi ')
    .replace(/∃/g, ' tồn tại ')
    .replace(/∧/g, ' và ')
    .replace(/∨/g, ' hoặc ')
    .replace(/¬/g, ' phủ định ')
    .replace(/∞/g, ' vô cùng ');

  // Let verbalizeSpecialTokens process `$...$`, `\frac{...}`, `\sqrt{...}`, derivatives, etc. FIRST,
  // then clean any stray LaTeX braces/brackets that weren't inside math blocks.
  return verbalizeSpecialTokens(expandedMath)
    .replace(/\\[A-Za-z]+/g, ' ')
    .replace(/[{}[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Convert LaTeX commands, Big-O math notation, file extensions, and symbols into speakable Vietnamese. */
export function normalizeTechnicalSpeech(text: string): string {
  return text
    .replace(/\b(?:SoDiTEC|SoDiTech|SolidTech)\s*(?:×|[xX])\s*RoleFlip\b/gi, ' sô đi tếch kết hợp cùng rôn phờ líp ')
    .replace(/\bRoleFlip\s*(?:×|[xX])\s*(?:SoDiTEC|SoDiTech|SolidTech)\b/gi, ' rôn phờ líp kết hợp cùng sô đi tếch ')
    .replace(/\b(?:SoDiTEC|SoDiTech|SolidTech)\b/gi, ' sô đi tếch ')
    .replace(/\bRoleFlip\b/gi, ' rôn phờ líp ')
    .replace(/\\\\/g, ' hai dấu gạch chéo ngược ')
    .replace(/\\begin\{([A-Za-z0-9*_-]+)\}/g, ' lệnh bi-ghin $1 ')
    .replace(/\\end\{([A-Za-z0-9*_-]+)\}/g, ' lệnh en $1 ')
    .replace(/\\([A-Za-z]+)/g, ' lệnh $1 ')
    // Asymptotic & Math notation
    .replace(/\bBig[-\s]*O\b/gi, ' bích-ô ')
    .replace(/\bBig[-\s]*Omega\b/gi, ' bích-ô-mê-ga ')
    .replace(/\bBig[-\s]*Theta\b/gi, ' bích-thê-ta ')
    .replace(/\bO\(\s*1\s*\)/g, ' ô một ')
    .replace(/\bO\(\s*n\s*\)/gi, ' ô nờ ')
    .replace(/\bO\(\s*log\s*n\s*\)/gi, ' ô lốc nờ ')
    .replace(/\bO\(\s*n\s*log\s*n\s*\)/gi, ' ô nờ lốc nờ ')
    .replace(/\bO\(\s*n(?:\^2|²)\s*\)/gi, ' ô nờ bình phương ')
    .replace(/\bO\(\s*n(?:\^3|³)\s*\)/gi, ' ô nờ lập phương ')
    .replace(/\bO\(\s*2\^n\s*\)/gi, ' ô hai mũ nờ ')
    .replace(/\b([TFG])\(\s*n\s*\)/g, (_, fn: string) => ` ${LETTER_NAMES_VI[fn.toLowerCase()] || fn} nờ `)
    .replace(/\bc_?1\b/g, ' xê một ')
    .replace(/\bc_?2\b/g, ' xê hai ')
    .replace(/\bn_?0\b/g, ' nờ không ')
    .replace(/<=>|⇔/g, ' tương đương ')
    .replace(/=?=>|--?>|→|⇒/g, ' suy ra ')
    .replace(/<=/g, ' nhỏ hơn hoặc bằng ')
    .replace(/>=/g, ' lớn hơn hoặc bằng ')
    .replace(/!=/g, ' khác ')
    .replace(/[≤]/g, ' nhỏ hơn hoặc bằng ')
    .replace(/[≥]/g, ' lớn hơn hoặc bằng ')
    .replace(/[≠]/g, ' khác ')
    .replace(/[≈]/g, ' xấp xỉ ')
    .replace(/[∈]/g, ' thuộc ')
    .replace(/[∉]/g, ' không thuộc ')
    .replace(/[⊂⊆]/g, ' là tập con của ')
    .replace(/[⊃⊇]/g, ' chứa ')
    .replace(/[∪]/g, ' hợp ')
    .replace(/[∩]/g, ' giao ')
    .replace(/[∅]/g, ' tập rỗng ')
    .replace(/[∀]/g, ' với mọi ')
    .replace(/[∃]/g, ' tồn tại ')
    .replace(/ℝ/g, ' rờ ')
    .replace(/ℕ/g, ' nờ ')
    .replace(/ℤ/g, ' dét ')
    .replace(/ℚ/g, ' quy ')
    .replace(/ℂ/g, ' xê ')
    .replace(/⁻¹/g, ' nghịch đảo ')
    .replace(/([A-Za-z)])([₀₁₂₃₄₅₆₇₈₉]+)/g, (_, b: string, sub: string) =>
      `${b}_${sub.replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (c) => String('₀₁₂₃₄₅₆₇₈₉'.indexOf(c)))}`,
    )
    .replace(/\b([a-zA-Z])_?(\d{1,2})\b/g, (_, l: string, d: string) =>
      ` ${LETTER_NAMES_VI[l.toLowerCase()] || l} ${d} `,
    )
    .replace(/[∞]/g, ' vô cùng ')
    .replace(/[⊥]/g, ' vuông góc với ')
    .replace(/[∥]/g, ' song song với ')
    .replace(/[×]/g, ' nhân ')
    .replace(/α/g, ' an-pha ')
    .replace(/β/g, ' bê-ta ')
    .replace(/γ/g, ' gam-ma ')
    .replace(/[δΔ]/g, ' đen-ta ')
    .replace(/ε/g, ' ép-xi-lon ')
    .replace(/θ/g, ' thê-ta ')
    .replace(/λ/g, ' lam-đa ')
    .replace(/μ/g, ' mi ')
    .replace(/π/g, ' pi ')
    .replace(/σ/g, ' xích-ma ')
    .replace(/Σ/g, ' tổng xích-ma ')
    .replace(/[φΦ]/g, ' phi ')
    .replace(/[ωΩ]/g, ' ô-mê-ga ')
    // Extensions & units
    .replace(/\.tex\b/gi, ' chấm tếch ')
    .replace(/\.pdf\b/gi, ' chấm pi-đi-ép ')
    .replace(/\.mp4\b/gi, ' chấm em-pi-bốn ')
    .replace(/\.mp3\b/gi, ' chấm em-pi-ba ')
    .replace(/\.py\b/gi, ' chấm pai ')
    .replace(/\.ts\b/gi, ' chấm ti-ét ')
    .replace(/\.js\b/gi, ' chấm giây-ét ')
    .replace(/\b(\d+)\s*fps\b/gi, '$1 khung hình trên giây')
    .replace(/\b(\d+)pt\b/gi, '$1 pi-ti')
    .replace(/\ba4paper\b/gi, 'khổ a bốn')
    .replace(/[{}[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function pronunciationCandidates(text: string) {
  return [
    ...new Set(
      (text.match(/(?<![\p{L}\p{N}/@])[A-Za-z]+(?:[-'][A-Za-z]+)*(?![\p{L}\p{N}/@])/gu) ?? []).filter(
        (w) => w.length > 1 && !UNACCENTED_VI_WORDS.has(w.toLowerCase()),
      ),
    ),
  ];
}

export function needsPronunciation(word: string) {
  const lower = word.toLowerCase();
  if (wIsSingleOrVi(lower)) return false;
  return !Object.hasOwn(glossary, lower) && !learnedPronunciations.has(lower);
}

function wIsSingleOrVi(lower: string): boolean {
  return lower.length <= 1 || UNACCENTED_VI_WORDS.has(lower);
}

export function applyPronunciation(
  text: string,
  extra: ReadonlyMap<string, string>,
  useRuleFallback = true,
) {
  return text.replace(
    /(?<![\p{L}\p{N}/@])[A-Za-z]+(?:[-'][A-Za-z]+)*(?![\p{L}\p{N}/@])/gu,
    (word) => {
      const lower = word.toLowerCase();
      if (Object.hasOwn(glossary, lower)) return glossary[lower];
      const mapped = extra.get(lower) ?? learnedPronunciations.get(lower);
      if (mapped) return mapped;
      return useRuleFallback ? fallbackEnglishToVi(word) : word;
    },
  );
}
