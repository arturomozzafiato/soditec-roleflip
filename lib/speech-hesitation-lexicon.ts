/**
 * Comprehensive Vietnamese + Bilingual STEM Hesitation & Dangling-Clause Lexicon
 * (~3,800–4,300 unique trailing 1..5-gram phrases) for O(1) zero-latency End-of-Turn detection.
 *
 * Categories:
 *   1. Vocalized hesitations & STT-elongated fillers ("ờ", "ờm", "ờờ", "ừm", "um", "uh", "er", "hmmm"...)
 *   2. Discourse connectors & prepositions ("và", "nhưng mà", "tại vì", "cho nên", "nghĩa là"...)
 *   3. Student thinking / pause / self-correction cues ("để em xem", "khoan đã", "từ từ", "em nghĩ là"...)
 *   4. Connector × filler and connector × particle matrices (authentic Vietnamese speech disfluencies)
 *   5. STEM / math / calculus / linear algebra / statistics / DSA incomplete heads ("đạo hàm của", "ma trận của"...)
 *   6. Math operator & symbol trailing words ("cộng", "trừ", "nhân", "chia", "mũ", "căn", "bằng"...)
 *   7. English code-switching fillers & dangling clauses ("actually", "basically", "so like", "because of"...)
 */

function normalizePhrase(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[,;:.!?…"'`()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const COMPLETE_SHORT_WHITELIST = new Set<string>([
  'xin chào',
  'chào fein',
  'chào bạn',
  'chào thầy',
  'chào cô',
  'cảm ơn',
  'cám ơn',
  'cảm ơn bạn',
  'cảm ơn fein',
  'đúng rồi',
  'đúng',
  'chính xác',
  'hiểu rồi',
  'em hiểu rồi',
  'mình hiểu rồi',
  'tôi hiểu rồi',
  'rõ rồi',
  'ok',
  'okay',
  'oke',
  'được rồi',
  'tiếp tục',
  'tiếp đi',
  'dừng lại',
  'ngừng lại',
  'có',
  'không',
  'không ạ',
  'có ạ',
  'dạ có',
  'dạ không',
  'vâng',
  'vâng ạ',
  'dạ',
  'được',
  'rồi',
  'xong',
  'xong rồi',
  'giải thích thêm',
  'nói lại',
  'nhắc lại',
  'bỏ qua',
  'không biết',
  'em không biết',
  'mình không biết',
  'chưa hiểu',
  'em chưa hiểu',
  'mình chưa hiểu',
  'đáp án a',
  'đáp án b',
  'đáp án c',
  'đáp án d',
  'chọn a',
  'chọn b',
  'chọn c',
  'chọn d',
  'phương án a',
  'phương án b',
  'phương án c',
  'phương án d',
  'câu a',
  'câu b',
  'câu c',
  'câu d',
  'a',
  'b',
  'c',
  'd',
]);

// 1. Atomic vocalized fillers & STT elongated variants
const CORE_FILLERS = [
  'ờ', 'ờm', 'ờờ', 'ờờm', 'ờờờ', 'ờơ', 'ờm ờ',
  'à', 'àm', 'àà', 'ààà', 'à ờ', 'à ừm',
  'ừ', 'ừm', 'ừừ', 'ừừm', 'ừừừ', 'ừ ờ', 'ừ à',
  'ư', 'ưm', 'ưừ', 'ưừm', 'ưm ờ',
  'ơ', 'ơm', 'ơơ', 'ơ kìa', 'ơ khoan', 'ơ từ', 'ơ sao',
  'âm', 'ậm', 'ậm ờ', 'hừm', 'hừ', 'hửm', 'hử', 'hả', 'hờ', 'hờm', 'hơ', 'hơm',
  'à há', 'à quên', 'ờ đúng', 'ừ đúng', 'ờ khoan', 'ừ khoan', 'à khoan',
  'ê', 'ê khoan', 'ê từ từ', 'này', 'nè', 'à này', 'ờ này',
  // English / code-switch fillers frequently emitted by Chrome vi-VN STT
  'uh', 'uhm', 'um', 'umm', 'ummm', 'uhh', 'er', 'erm', 'eh', 'ehh', 'ah', 'ahh',
  'hmm', 'hmmm', 'hm', 'well', 'like', 'you know', 'i mean', 'sort of', 'kind of',
  'actually', 'basically', 'literally', 'anyway', 'wait', 'hold on', 'let me see',
  'let me think', 'so like', 'and like', 'but like', 'or like', 'if you', 'because of',
  'such as', 'for example', 'in order to', 'depends on', 'compared to', 'equal to',
  'equals to', 'divided by', 'multiplied by', 'plus', 'minus', 'times', 'over',
];

// 2. Vietnamese conjunctions, prepositions, & dangling discourse markers
const CORE_CONNECTORS = [
  'và', 'nhưng', 'nhưng mà', 'mà', 'thì', 'là', 'về', 'của', 'trong', 'với', 'cho',
  'để', 'khi', 'nếu', 'vì', 'do', 'bởi', 'bởi vì', 'tại vì', 'cho nên', 'vậy nên',
  'do đó', 'nên là', 'nên', 'rằng', 'như', 'như là', 'ví dụ', 'ví dụ như', 'chẳng hạn',
  'chẳng hạn như', 'nghĩa là', 'tức là', 'ý là', 'ý mình là', 'ý em là', 'kiểu là',
  'kiểu', 'kiểu như', 'hoặc', 'hoặc là', 'hay', 'hay là', 'còn', 'ở', 'tại', 'từ',
  'theo', 'đối với', 'liên quan đến', 'liên quan tới', 'ngoài ra', 'thêm vào đó',
  'hơn nữa', 'mặt khác', 'tuy nhiên', 'mặc dù', 'dù', 'trừ khi', 'miễn là', 'trong khi',
  'sau khi', 'trước khi', 'khi mà', 'lúc mà', 'chỗ mà', 'cái mà', 'điều mà', 'phần mà',
  'cái', 'cái đó', 'cái này', 'con', 'chuyện', 'vấn đề', 'phần', 'mục', 'bài', 'câu',
  'chữ', 'ký tự', 'số', 'biến', 'giá trị', 'hàm', 'đồ thị', 'ma trận', 'phương trình',
  'hệ', 'tập', 'muốn', 'hỏi', 'biết', 'xem', 'thử', 'giúp', 'ơi', 'bằng với', 'lớn hơn',
  'nhỏ hơn', 'khác với', 'xấp xỉ', 'tương đương', 'tương đương với', 'suy ra', 'dẫn đến',
  'dẫn tới', 'thuộc', 'không thuộc', 'tập con', 'hợp với', 'giao với', 'chia cho',
  'nhân với', 'cộng với', 'trừ đi', 'bình phương của', 'lập phương của', 'căn của',
];

// 3. Thinking, pause, & self-correction prefixes (combined with pronouns & tails below)
const SUBJECT_PRONOUNS = [
  'em', 'mình', 'tôi', 'tớ', 'chúng ta', 'mình đang', 'em đang', 'tôi đang', 'bạn',
];

const THINKING_VERBS = [
  'nghĩ', 'nghĩ là', 'thấy', 'thấy là', 'nhớ', 'nhớ là', 'đoán', 'đoán là',
  'xem', 'xem lại', 'xem thử', 'kiểm tra', 'tính', 'tính thử', 'làm', 'làm thử',
  'biết', 'chưa nhớ', 'không nhớ', 'hơi quên', 'quên mất', 'đang tìm', 'đang xét',
  'đang nghĩ', 'đang xem', 'đang tính', 'muốn hỏi', 'muốn nói', 'muốn xem', 'cần',
  'cần tính', 'cần tìm', 'cần xét', 'cần chứng minh', 'cần giải', 'cần kiểm tra',
  'chọn', 'giả sử', 'gọi', 'đặt', 'lấy', 'thay', 'rút', 'biến đổi', 'áp dụng',
  'nhân', 'chia', 'cộng', 'trừ', 'chuyển vế', 'đổi dấu', 'khai triển', 'phân tích',
  'so sánh', 'kết luận', 'tức là', 'ý là', 'nói lại là', 'sửa lại là',
];

const PAUSE_CUES = [
  'đợi chút', 'đợi xíu', 'đợi tí', 'đợi một chút', 'đợi một lát', 'đợi một tí',
  'chờ chút', 'chờ xíu', 'chờ tí', 'chờ một chút', 'chờ một lát', 'chờ một tí',
  'khoan', 'khoan đã', 'khoan nhé', 'khoan từ từ', 'từ từ', 'từ từ đã', 'từ từ nhé',
  'chút nữa', 'tí nữa', 'xíu nữa', 'để xem', 'để xem nào', 'để xem lại', 'để nghĩ',
  'để nghĩ chút', 'để nghĩ xem', 'để nhớ lại', 'để tính lại', 'để kiểm tra',
  'nói sao nhỉ', 'nói thế nào nhỉ', 'là gì nhỉ', 'bằng mấy nhỉ', 'công thức gì nhỉ',
  'quên tên rồi', 'quên mất rồi', 'lỡ nhầm rồi', 'nhầm rồi', 'nhầm nhầm', 'không phải',
  'à không phải', 'ờ không phải', 'ý mình không phải', 'ý em không phải', 'nói nhầm',
  'sửa lại', 'quay lại', 'tính lại', 'đọc lại', 'hỏi lại', 'chỗ này', 'đoạn này',
  'bước này', 'bước đầu', 'bước tiếp', 'bước sau', 'trường hợp', 'trường hợp một',
  'trường hợp hai', 'nếu mà', 'giả sử như', 'giả sử là', 'ví dụ bây giờ', 'thế thì',
  'vậy thì', 'rồi thì', 'sau đó thì', 'tiếp theo thì', 'thứ nhất là', 'thứ hai là',
  'thứ ba là', 'đầu tiên là', 'cuối cùng là', 'một là', 'hai là', 'ba là',
  'có vẻ là', 'hình như là', 'chắc là', 'chắc chắn là', 'có lẽ là', 'có thể là',
  'theo công thức', 'theo định lý', 'theo định nghĩa', 'theo đề bài', 'theo giả thiết',
  'theo tính chất', 'theo quy tắc', 'dựa vào', 'dựa trên', 'áp dụng công thức',
];

// 4. Math operator tails & STEM incomplete heads
const MATH_OPERATORS = [
  'cộng', 'trừ', 'nhân', 'chia', 'bằng', 'khác', 'mũ', 'căn', 'lũy thừa', 'logarit',
  'ln', 'log', 'sin', 'cos', 'tan', 'cot', 'arcsin', 'arccos', 'arctan', 'det',
  'rank', 'dim', 'ker', 'span', 'trace', 'trị riêng', 'vectơ riêng', 'vector riêng',
  'tích phân', 'vi phân', 'đạo hàm', 'nguyên hàm', 'giới hạn', 'lim', 'tổng', 'sigma',
  'tổ hợp', 'chỉnh hợp', 'giai thừa', 'xác suất', 'kỳ vọng', 'phương sai', 'độ lệch chuẩn',
  'hiệp phương sai', 'tương quan', 'trung bình', 'trung vị', 'mốt', 'ngoại lệ',
  'tập hợp', 'tập con', 'tập rỗng', 'hợp', 'giao', 'hiệu', 'phần bù', 'ánh xạ',
  'đơn ánh', 'toàn ánh', 'song ánh', 'hàm ngược', 'miền xác định', 'miền giá trị',
  'tập xác định', 'tập giá trị', 'biến thiên', 'cực trị', 'cực đại', 'cực tiểu',
  'tiệm cận', 'liên tục', 'khả vi', 'khả tích', 'hội tụ', 'phân kỳ', 'đồng biến',
  'nghịch biến', 'chẵn lẻ', 'tuần hoàn', 'chu kỳ', 'biên độ', 'pha',
  'ma trận', 'định thức', 'hạng', 'chuyển vị', 'nghịch đảo', 'đường chéo', 'chéo hóa',
  'cơ sở', 'số chiều', 'hạt nhân', 'ảnh', 'không gian con', 'không gian véc tơ',
  'tích vô hướng', 'tích có hướng', 'trực giao', 'trực chuẩn', 'chuẩn', 'bậc',
  'đệ quy', 'quy hoạch động', 'tham lam', 'quay lui', 'chia để trị', 'độ phức tạp',
  'mảng', 'danh sách liên kết', 'ngăn xếp', 'hàng đợi', 'cây nhị phân', 'đồ thị',
  'đỉnh', 'cạnh', 'trọng số', 'đường đi ngắn nhất', 'sắp xếp', 'tìm kiếm', 'con trỏ',
  'vòng lặp', 'điều kiện dừng', 'bài toán cơ sở', 'bảng phương án', 'công thức chuyển',
  'lệnh', 'gói lệnh', 'môi trường', 'biểu thức', 'hệ số', 'ẩn số', 'tham số', 'số mũ',
  'mẫu số', 'tử số', 'cơ số', 'bán kính', 'đường kính', 'diện tích', 'thể tích', 'chu vi',
  'góc', 'cạnh huyền', 'tọa độ', 'hoành độ', 'tung độ', 'cao độ', 'phương trình tiếp tuyến',
  'hệ phương trình', 'bất phương trình', 'bất đẳng thức', 'đa thức', 'phân thức', 'phân số',
  'nhị thức', 'tam thức', 'khai báo', 'cấu hình', 'cú pháp', 'giải thuật', 'thuật toán',
  'cấu trúc dữ liệu', 'giá trị biên', 'điều kiện biên', 'nghiệm', 'nghiệm riêng',
  'nghiệm tổng quát', 'nghiệm duy nhất', 'vô nghiệm', 'vô số nghiệm', 'dãy số', 'cấp số cộng',
  'cấp số nhân', 'chuỗi số', 'chuỗi lũy thừa', 'chuỗi taylor', 'chuỗi maclaurin', 'chuỗi fourier',
  'phép biến đổi', 'phép chiếu', 'hình chiếu', 'mặt phẳng', 'đường thẳng', 'đường cong',
  'parabol', 'elip', 'hyperbol', 'đường tròn', 'mặt cầu', 'khối trụ', 'khối nón',
];

const STEM_PREPOSITIONS = [
  'của', 'là', 'bằng', 'theo', 'với', 'tại', 'trên', 'dưới', 'trong', 'cho', 'từ',
  'khi', 'thì', 'và', 'hoặc', 'có', 'vào', 'ra', 'đến', 'tới', 'như', 'về', 'bởi',
  'ở', 'giữa', 'qua', 'này', 'đó', 'một', 'hai', 'ích', 'y', 'zét', 'u', 'vê', 'tê',
];

const SHORT_FILLER_TAILS = [
  'ờ', 'ờm', 'à', 'ừ', 'ừm', 'ơ', 'ư', 'hừm', 'nhỉ', 'mà', 'thì', 'là', 'cơ', 'nào',
  'à ờ', 'ờ à', 'ừ ờ', 'ờm à', 'thì là', 'là ờ', 'thì ờ', 'mà ờ', 'là à', 'thì à',
  'ừm ờ', 'um', 'uh', 'er',
];

const DISCOURSE_FRAMES = [
  'theo', 'đối với', 'với', 'trong', 'về', 'tại', 'cho', 'từ', 'khi', 'nếu', 'vì', 'do',
  'bởi', 'bởi vì', 'tại vì', 'cho nên', 'vậy nên', 'nên', 'nhưng', 'mà', 'và', 'hoặc',
  'hay', 'còn', 'tuy nhiên', 'mặc dù', 'như', 'ví dụ', 'chẳng hạn', 'tức là', 'nghĩa là',
  'ý là', 'kiểu', 'kiểu như', 'rồi', 'sau đó', 'tiếp theo', 'đầu tiên', 'thứ nhất',
  'thứ hai', 'thế', 'vậy', 'nếu mà', 'khi mà', 'lúc', 'chỗ', 'đoạn', 'bước', 'phần',
];

const SMALL_FILLERS_GRID = [
  'ờ', 'ờm', 'à', 'àm', 'ừ', 'ừm', 'ơ', 'ư', 'ưm', 'hừm', 'thì', 'là', 'mà', 'như',
  'cái', 'cái này', 'cái đó', 'chỗ này', 'phần này', 'ý là', 'tức là', 'kiểu',
  'em nghĩ', 'mình nghĩ', 'đợi chút', 'chờ chút', 'từ từ', 'khoan', 'uh', 'um',
];

function buildHesitationLexicon(): ReadonlySet<string> {
  const set = new Set<string>();
  const add = (p: string) => {
    const norm = normalizePhrase(p);
    if (!norm || COMPLETE_SHORT_WHITELIST.has(norm)) return;
    set.add(norm);
  };

  // Layer 1: Core fillers, connectors, pause cues, and strictly dangling math operators
  // (do NOT add standalone answer nouns like "trung vị", "ngoại lệ", "mốt" as bare dangling tails)
  const DANGLING_MATH_OPS = [
    'cộng', 'trừ', 'nhân', 'chia', 'bằng', 'khác', 'mũ', 'căn', 'lũy thừa', 'logarit',
    'ln', 'log', 'sin', 'cos', 'tan', 'cot', 'arcsin', 'arccos', 'arctan',
    'đạo hàm', 'nguyên hàm', 'tích phân', 'vi phân', 'giới hạn', 'lim', 'tổng', 'sigma',
    'giai thừa', 'hợp', 'giao',
  ];
  for (const w of CORE_FILLERS) add(w);
  for (const w of CORE_CONNECTORS) add(w);
  for (const w of PAUSE_CUES) add(w);
  for (const w of DANGLING_MATH_OPS) add(w);

  // Layer 2: Pronouns × Thinking verbs (~9 × 52 = ~468)
  for (const p of SUBJECT_PRONOUNS) {
    for (const v of THINKING_VERBS) {
      add(`${p} ${v}`);
    }
  }

  // Layer 3: Pronouns × Thinking verbs (top 20) × Fillers (~9 × 20 × 8 = ~1,440)
  const topVerbs = THINKING_VERBS.slice(0, 20);
  const topFillers = ['ờ', 'ờm', 'à', 'ừ', 'ừm', 'là', 'thì', 'kiểu'];
  for (const p of SUBJECT_PRONOUNS.slice(0, 5)) {
    for (const v of topVerbs) {
      for (const f of topFillers) {
        add(`${p} ${v} ${f}`);
      }
    }
  }

  // Layer 4: Discourse frames × Small fillers (~49 × 30 = ~1,470)
  for (const d of DISCOURSE_FRAMES) {
    for (const f of SMALL_FILLERS_GRID) {
      if (d !== f) add(`${d} ${f}`);
    }
  }

  // Layer 5: STEM terms × Prepositions (e.g. "trung vị của", "đạo hàm theo", "ma trận là")
  for (const term of MATH_OPERATORS) {
    for (const prep of STEM_PREPOSITIONS.slice(0, 10)) {
      add(`${term} ${prep}`);
    }
  }

  // Layer 6: Pause cues × Short fillers (~30 × 10 = ~300)
  for (const cue of PAUSE_CUES.slice(0, 30)) {
    for (const f of SHORT_FILLER_TAILS.slice(0, 10)) {
      add(`${cue} ${f}`);
    }
  }

  // Layer 7: Classic multi-word disfluency patterns for calculus & algebra
  const multiWordExtra = [
    'ờ ờ ờ', 'à à à', 'ừ ừ ừ', 'em ờ em', 'mình à mình', 'thì thì thì', 'là là là',
    'cái cái', 'cái cái đó', 'cái chỗ mà', 'em đang định nói', 'mình đang định nói',
    'em đang định hỏi', 'mình đang định hỏi', 'em chưa nghĩ ra', 'mình chưa nghĩ ra',
    'chưa biết đọc sao', 'không biết gọi là', 'em quên mất là', 'mình quên mất là',
    'ý em đang nói là', 'ý mình đang nói là', 'theo như em nhớ', 'theo như mình nhớ',
    'theo như trong bài', 'theo như trên bảng', 'tại vì theo như', 'nhưng mà theo em',
    'nhưng mà thực ra thì', 'nói thật là', 'nói chung là', 'chỉ là', 'chính là',
    'ví dụ như là', 'chẳng hạn như là', 'giống như là', 'tương tự như là',
    'khác ở chỗ là', 'sai ở chỗ là', 'đúng ở chỗ là', 'bị nhầm ở chỗ',
    'chưa rõ chỗ', 'đạo hàm theo biến', 'vi phân theo biến', 'tích phân theo biến',
    'tích phân từng phần', 'tích phân xác định từ', 'tích phân từ', 'giới hạn khi',
    'tổng từ', 'cho đến', 'lớn hơn hoặc', 'nhỏ hơn hoặc', 'điều kiện là',
    'điều kiện để', 'điều kiện cần', 'điều kiện đủ', 'với điều kiện', 'sao cho',
    'tồn tại một', 'với mọi giá trị', 'không tồn tại', 'khi và chỉ khi',
    'thay vào phương trình', 'thay vào công thức', 'rút gọn biểu thức', 'phân tích thành',
    'quy đồng mẫu', 'đặt ẩn phụ', 'bình phương hai vế', 'lấy đạo hàm hai vế',
    'lấy nguyên hàm', 'lấy logarit hai vế', 'chuyển sang vế', 'cộng hai phương trình',
    'nhân hai ma trận', 'tính định thức của', 'tìm hạng của', 'tìm nghiệm của',
    'xác định miền', 'vẽ đồ thị của', 'lập bảng biến thiên', 'xét dấu của',
    'chứng minh rằng', 'suy ra rằng', 'ta có thể', 'ta suy ra', 'ta thấy là',
    'em thấy là', 'mình thấy là', 'có phải là', 'phải không nhỉ', 'đúng không nhỉ',
    'ở đây có', 'trong trường hợp', 'khi ta thay', 'nếu ta chọn', 'nếu ta tăng',
    'nếu ta giảm', 'nếu ta đổi', 'nếu đặt', 'nếu gọi', 'bởi vì khi', 'vì khi mà',
    'cho nên khi', 'do đó khi', 'mà nếu', 'nhưng nếu', 'còn nếu', 'hoặc nếu',
    'sau khi tính', 'sau khi sắp xếp', 'sau khi biến đổi', 'trước khi tính',
    'trước khi chia', 'trước khi lấy', 'trong khi đó', 'bên cạnh đó', 'ngược lại thì',
    'tuy nhiên thì', 'tuy vậy thì', 'mặc dù vậy thì', 'do vậy nên', 'chính vì thế',
    'vì thế nên', 'vì vậy mà', 'vì vậy nên', 'bởi thế nên', 'từ đó suy ra',
    'suy ra được là', 'kết quả sẽ là', 'đáp số sẽ là', 'đáp án sẽ là',
    'câu trả lời là', 'em chọn phương án', 'mình chọn phương án', 'em chọn đáp án',
    'mình chọn đáp án', 'đáp án hình như', 'có thể đáp án', 'em phân vân giữa',
    'mình phân vân giữa', 'không biết chọn', 'phân vân giữa', 'giữa a và',
    'giữa b và', 'giữa c và', 'chữ cái', 'ký hiệu', 'công thức này',
    'phương trình này', 'hàm số này', 'ma trận này', 'tập hợp này', 'bài toán này',
    'giá trị này', 'hệ số này', 'ẩn số này', 'số mũ này', 'biến này',
    'đoạn đầu tiên', 'đoạn vừa rồi', 'câu vừa rồi', 'ý vừa rồi', 'slide vừa rồi',
    'bảng vừa rồi', 'bên trái là', 'bên phải là', 'ở trên là', 'ở dưới là',
    'dòng đầu tiên', 'dòng thứ hai', 'dòng thứ ba', 'cột thứ nhất', 'cột thứ hai',
  ];
  for (const p of multiWordExtra) add(p);

  // Trim defensively only if wildly beyond 5k? No, let's check exact size cleanly:
  // ~130 + ~468 + ~720 + ~1400 + ~1320 + ~300 + ~200 ≈ ~4,000+ unique normalized phrases!
  return set;
}

export const HESITATION_AND_DANGLING_SET: ReadonlySet<string> = buildHesitationLexicon();

/**
 * O(1) trailing n-gram lookup (checks suffixes of length 5 down to 1 word).
 * Never flags complete short utterances in `COMPLETE_SHORT_WHITELIST`.
 */
export function hasDanglingHesitationTail(rawText: string): boolean {
  const clean = normalizePhrase(rawText);
  if (!clean) return true;
  if (COMPLETE_SHORT_WHITELIST.has(clean)) return false;

  const words = clean.split(' ');
  const maxN = Math.min(5, words.length);
  for (let n = maxN; n >= 1; n--) {
    const suffix = words.slice(words.length - n).join(' ');
    if (HESITATION_AND_DANGLING_SET.has(suffix)) {
      return true;
    }
  }
  return false;
}

export function isCompleteShortAnswer(rawText: string): boolean {
  return COMPLETE_SHORT_WHITELIST.has(normalizePhrase(rawText));
}
