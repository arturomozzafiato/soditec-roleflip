export type VoicePromptCategory =
  | 'vi_lecture'
  | 'bilingual_stem'
  | 'en_academic'
  | 'fein_socratic'
  | 'special_notation';

export interface VoicePromptItem {
  id: string;
  category: VoicePromptCategory;
  text: string;
  tip?: string;
}

export const VOICE_CATEGORY_META: Record<
  VoicePromptCategory,
  { label: string; targetSharePct: number; fixedGoalSeconds?: number; badgeColor: string; guide: string }
> = {
  special_notation: {
    label: 'Số đọc, mã học phần & ký hiệu',
    targetSharePct: 8,
    fixedGoalSeconds: 15 * 60,
    badgeColor: '#7c3aed',
    guide: 'Đọc rõ từng chữ cái mã học phần, con số và biểu thức theo nhịp tự nhiên.',
  },
  bilingual_stem: {
    label: 'Song ngữ Việt – Anh',
    targetSharePct: 50,
    badgeColor: '#1267d6',
    guide: 'Chuyển mượt giữa tiếng Việt và thuật ngữ tiếng Anh ngay trong câu.',
  },
  en_academic: {
    label: 'Tiếng Anh học thuật',
    targetSharePct: 32,
    badgeColor: '#0f766e',
    guide: 'Đọc tiếng Anh tự nhiên, rõ trọng âm và âm cuối.',
  },
  fein_socratic: {
    label: 'Đối thoại gợi mở',
    targetSharePct: 7,
    badgeColor: '#b45309',
    guide: 'Ngữ điệu trò chuyện thân thiện, gợi mở.',
  },
  vi_lecture: {
    label: 'Tiếng Việt giảng bài',
    targetSharePct: 3,
    badgeColor: '#475569',
    guide: 'Giọng giảng bài rõ ràng, đĩnh đạc.',
  },
};

export const INITIAL_VOICE_PROMPTS: VoicePromptItem[] = [
  // ==================== 1. TIẾNG VIỆT GIẢNG BÀI CHUẨN (PHỦ ĐỦ ÂM VỊ & 6 THANH ĐIỆU) ====================
  {
    id: 'vi-001',
    category: 'vi_lecture',
    text: 'Chào các bạn sinh viên, hôm nay chúng ta sẽ cùng khám phá một chủ đề nền tảng nhưng cực kỳ thú vị trong học phần này.',
    tip: 'Mở đầu tươi tắn, ấm áp, nghỉ nhẹ sau dấu phẩy.',
  },
  {
    id: 'vi-002',
    category: 'vi_lecture',
    text: 'Trước khi đi vào định nghĩa hình thức và công thức tổng quát, hãy cùng quan sát một ví dụ rất gần gũi trong đời sống hàng ngày.',
  },
  {
    id: 'vi-003',
    category: 'vi_lecture',
    text: 'Nếu ta chỉ học thuộc lòng công thức mà quên kiểm tra điều kiện biên, lời giải trông có vẻ hợp lý nhưng sẽ sai ngay ở trường hợp suy biến.',
  },
  {
    id: 'vi-004',
    category: 'vi_lecture',
    text: 'Xét hệ phương trình tuyến tính thuần nhất gồm m phương trình và n ẩn số với ma trận hệ số thực A.',
  },
  {
    id: 'vi-005',
    category: 'vi_lecture',
    text: 'Khi định thức của ma trận vuông A khác không, hệ phương trình có duy nhất một nghiệm được tính trực tiếp qua thương của hai định thức.',
  },
  {
    id: 'vi-006',
    category: 'vi_lecture',
    text: 'Hãy nhìn thật kỹ dòng thứ hai trên bảng trắng: mỗi phép biến đổi sơ cấp theo hàng đều bảo toàn tập nghiệm của hệ ban đầu.',
  },
  {
    id: 'vi-007',
    category: 'vi_lecture',
    text: 'Một tập con khác rỗng của không gian véc-tơ chỉ trở thành không gian con khi nó đóng kín với cả phép cộng lẫn phép nhân vô hướng.',
  },
  {
    id: 'vi-008',
    category: 'vi_lecture',
    text: 'Giả sử một nhóm năm bạn đọc lần lượt hai, bốn, sáu, tám và bốn mươi trang sách trong một buổi chiều cuối tuần.',
  },
  {
    id: 'vi-009',
    category: 'vi_lecture',
    text: 'Giá trị bốn mươi lớn vượt trội so với phần còn lại nên kéo lệch số trung bình cộng lên cao hơn hẳn mức điển hình của cả nhóm.',
  },
  {
    id: 'vi-010',
    category: 'vi_lecture',
    text: 'Ngược lại, số trung vị nằm ngay vị trí chính giữa sau khi sắp xếp tăng dần nên hầu như không bị lung lay bởi các điểm ngoại lệ.',
  },
  {
    id: 'vi-011',
    category: 'vi_lecture',
    text: 'Bước một, tóm tắt đầy đủ các giả thiết đề bài đã cho và xác định rõ đại lượng cần tìm cùng miền giá trị hợp lệ.',
  },
  {
    id: 'vi-012',
    category: 'vi_lecture',
    text: 'Bước hai, lựa chọn bất biến thích hợp để chứng minh thuật toán luôn tiến dần về điều kiện dừng sau hữu hạn bước lặp.',
  },
  {
    id: 'vi-013',
    category: 'vi_lecture',
    text: 'Bước ba, thay ngược kết quả vừa tìm được vào phương trình gốc nhằm đối chiếu và loại bỏ toàn bộ nghiệm ngoại lai.',
  },
  {
    id: 'vi-014',
    category: 'vi_lecture',
    text: 'Sự khác biệt cốt lõi giữa hai phương pháp này nằm ở cách đánh đổi giữa dung lượng bộ nhớ phụ và tốc độ truy xuất.',
  },
  {
    id: 'vi-015',
    category: 'vi_lecture',
    text: 'Với một triệu phần tử đã được sắp thứ tự, phép chặt nhị phân chỉ cần tối đa hai mươi lần so sánh để tìm ra vị trí chính xác.',
  },
  {
    id: 'vi-016',
    category: 'vi_lecture',
    text: 'Những lỗi nhầm lẫn kiểu này xuất hiện rất thường xuyên trong bài thi giữa kỳ cũng như khi lập trình xử lý dữ liệu lớn.',
  },
  {
    id: 'vi-017',
    category: 'vi_lecture',
    text: 'Ta ký hiệu hợp của hai tập hợp là tập gồm mọi phần tử thuộc ít nhất một trong hai tập hợp thành phần.',
  },
  {
    id: 'vi-018',
    category: 'vi_lecture',
    text: 'Phép giao giữ lại những phần tử chung xuất hiện đồng thời ở cả hai phía, còn phép hiệu loại bỏ các phần tử trùng nhau.',
  },
  {
    id: 'vi-019',
    category: 'vi_lecture',
    text: 'Khi chiếu vuông góc một véc-tơ bất kỳ lên không gian con hữu hạn chiều, khoảng cách sai số thu được là nhỏ nhất có thể.',
  },
  {
    id: 'vi-020',
    category: 'vi_lecture',
    text: 'Tổng kết lại bài học hôm nay, các bạn hãy ghi nhớ ba nguyên lý nền tảng đang được đóng khung màu xanh ở cuối bảng.',
  },
  {
    id: 'vi-021',
    category: 'vi_lecture',
    text: 'Buổi học kế tiếp sẽ mở rộng trực tiếp kết quả này sang bài toán chéo hóa trực giao và dạng toàn phương xác định dương.',
  },
  {
    id: 'vi-022',
    category: 'vi_lecture',
    text: 'Năm hai nghìn không trăm hai mươi sáu đánh dấu bước chuyển mình mạnh mẽ của các nền tảng học tập chủ động ứng dụng trí tuệ nhân tạo.',
  },
  {
    id: 'vi-023',
    category: 'vi_lecture',
    text: 'Mỗi bài giảng kéo dài khoảng mười hai đến mười lăm phút, kết hợp nhịp nhàng giữa nét viết tay trực quan và ví dụ minh họa.',
  },
  {
    id: 'vi-024',
    category: 'vi_lecture',
    text: 'Đạo hàm riêng theo từng biến đo lường tốc độ biến thiên tức thời của hàm nhiều biến khi giữ cố định tất cả các chiều còn lại.',
  },
  {
    id: 'vi-025',
    category: 'vi_lecture',
    text: 'Tích phân xác định trên đoạn đóng từ không đến một có thể hiểu trực quan là diện tích hình phẳng giới hạn bởi đồ thị hàm số.',
  },

  // ==================== 2. SONG NGỮ VIỆT - ANH CHUYÊN NGÀNH (CODE-SWITCHING) ====================
  {
    id: 'bi-001',
    category: 'bilingual_stem',
    text: 'Đây chính là mẫu tham chiếu chuẩn kết hợp cả tiếng Việt tự nhiên lẫn các thuật ngữ tiếng Anh như Dynamic Programming, Base Case và Time Complexity.',
    tip: 'Câu mẫu vàng (Anchor Reference) — hãy đọc thật trôi chảy, rõ âm gió tiếng Anh!',
  },
  {
    id: 'bi-002',
    category: 'bilingual_stem',
    text: 'Trong kỹ thuật Dynamic Programming, ta kết hợp cấu trúc Optimal Substructure với bảng nhớ Memoization để tránh tính lặp các Overlapping Subproblems.',
  },
  {
    id: 'bi-003',
    category: 'bilingual_stem',
    text: 'Nếu quên kiểm tra Base Case ở đầu hàm đệ quy, mỗi lời gọi mới tiếp tục đẩy stack frame vào Call Stack và gây lỗi Stack Overflow.',
  },
  {
    id: 'bi-004',
    category: 'bilingual_stem',
    text: 'Khi phân tích Asymptotic Complexity bằng ký hiệu Big-O, thuật toán Merge Sort luôn đảm bảo cận trên O of n log n ngay cả trong Worst Case.',
  },
  {
    id: 'bi-005',
    category: 'bilingual_stem',
    text: 'Trên cấu trúc Binary Search Tree cân bằng như AVL Tree hoặc Red-Black Tree, các thao tác lookup, insert và delete đều chạy rất nhanh.',
  },
  {
    id: 'bi-006',
    category: 'bilingual_stem',
    text: 'Một véc-tơ khác không v được gọi là Eigenvector ứng với Eigenvalue lambda của Linear Transformation T nếu ảnh của nó chỉ bị co giãn tỷ lệ.',
  },
  {
    id: 'bi-007',
    category: 'bilingual_stem',
    text: 'Quy trình trực giao hóa Gram-Schmidt giúp chuyển một Basis độc lập tuyến tính bất kỳ thành một Orthonormal Basis trong Inner Product Space.',
  },
  {
    id: 'bi-008',
    category: 'bilingual_stem',
    text: 'Khi huấn luyện mạng Transformer bằng thuật toán AdamW Optimizer, việc điều chỉnh Learning Rate Warmup giúp quá trình Gradient Descent hội tụ ổn định hơn.',
  },
  {
    id: 'bi-009',
    category: 'bilingual_stem',
    text: 'Kiến trúc Flow Matching trong F5-TTS dự đoán trực tiếp Vector Field liên tục thay vì sinh từng Audio Token tuần tự như mô hình Autoregressive.',
  },
  {
    id: 'bi-010',
    category: 'bilingual_stem',
    text: 'Ở tầng Backend, chúng ta triển khai dịch vụ trên Google Cloud Run kết hợp lưu trữ Object Storage tại Cloudflare R2 thông qua giao thức HTTP Streaming.',
  },
  {
    id: 'bi-011',
    category: 'bilingual_stem',
    text: 'Mọi tài liệu LaTeX đều chia làm hai phần tách biệt: phần Preamble chứa lệnh documentclass và usepackage, còn phần Document Environment chứa nội dung hiển thị.',
  },
  {
    id: 'bi-012',
    category: 'bilingual_stem',
    text: 'Để xác thực người dùng an toàn qua giao thức OAuth 2.0 với PKCE, hệ thống kiểm tra chữ ký số trên JSON Web Token trước khi cấp Session Cookie.',
  },
  {
    id: 'bi-013',
    category: 'bilingual_stem',
    text: 'Khi thiết kế RESTful API hoặc WebSocket Server, ta cần chú ý thông số Time To First Byte và cơ chế Rate Limiting để chống quá tải.',
  },
  {
    id: 'bi-014',
    category: 'bilingual_stem',
    text: 'Trong ngôn ngữ TypeScript và React, việc tách biệt Server Components với Client Components giúp giảm đáng kể kích thước JavaScript Bundle tải về trình duyệt.',
  },
  {
    id: 'bi-015',
    category: 'bilingual_stem',
    text: 'Phương pháp Active Recall kết hợp Spaced Repetition và Socratic Questioning giúp sinh viên hiểu sâu bản chất thay vì học vẹt Rote Memorization.',
  },
  {
    id: 'bi-016',
    category: 'bilingual_stem',
    text: 'Khi chạy truy vấn trên cơ sở dữ liệu SQLite ở chế độ Write-Ahead Logging, nhiều luồng đọc Concurrent Reads có thể diễn ra song song mà không khóa bảng.',
  },
  {
    id: 'bi-017',
    category: 'bilingual_stem',
    text: 'Ta áp dụng Singular Value Decomposition để xấp xỉ ma trận hạng thấp Low-Rank Approximation trong các bài toán nén ảnh và hệ gợi ý Recommendation Systems.',
  },
  {
    id: 'bi-018',
    category: 'bilingual_stem',
    text: 'Hàm mục tiêu Cross-Entropy Loss đo khoảng cách phân phối xác suất giữa đầu ra Softmax của mô hình và nhãn thực tế Ground Truth.',
  },

  // ==================== 3. TIẾNG ANH HỌC THUẬT THUẦN (PURE ENGLISH LECTURES) ====================
  {
    id: 'en-001',
    category: 'en_academic',
    text: 'Welcome back everyone. In today’s lecture, we will explore how linear transformations map vectors between finite-dimensional vector spaces.',
    tip: 'Đọc tiếng Anh học thuật tự nhiên, nhấn rõ từ khóa chính.',
  },
  {
    id: 'en-002',
    category: 'en_academic',
    text: 'A square matrix is invertible if and only if its determinant is non-zero, which means all of its column vectors are linearly independent.',
  },
  {
    id: 'en-003',
    category: 'en_academic',
    text: 'Instead of measuring raw execution time in milliseconds, computer scientists analyze how the number of elementary operations scales with input size.',
  },
  {
    id: 'en-004',
    category: 'en_academic',
    text: 'Dynamic programming transforms an exponential recursive tree into a linear or polynomial table lookup by caching intermediate subproblem solutions.',
  },
  {
    id: 'en-005',
    category: 'en_academic',
    text: 'Notice what happens at the boundary condition when the input array is empty or contains only a single element.',
  },
  {
    id: 'en-006',
    category: 'en_academic',
    text: 'By the rank-nullity theorem, the dimension of the domain equals the rank of the transformation plus the dimension of its kernel.',
  },
  {
    id: 'en-007',
    category: 'en_academic',
    text: 'Let us walk through this worked example step by step on the whiteboard so you can see exactly where each term comes from.',
  },
  {
    id: 'en-008',
    category: 'en_academic',
    text: 'Can you explain in your own words why binary search requires the underlying collection to be sorted beforehand?',
  },
  {
    id: 'en-009',
    category: 'en_academic',
    text: 'When fine-tuning a flow-matching speech model on bilingual recordings, consistent microphone distance and clean room acoustics make a dramatic difference.',
  },
  {
    id: 'en-010',
    category: 'en_academic',
    text: 'To summarize, always verify your base case first, define the recurrence relation clearly, and analyze both time and space complexity.',
  },

  // ==================== 4. ĐỐI THOẠI SOCRATIC CỦA FEIN (GIÀU BIỂU CẢM & NGỮ ĐIỆU HỎI) ====================
  {
    id: 'fein-001',
    category: 'fein_socratic',
    text: 'Chính xác luôn! Bạn đã nắm rất chắc bản chất của điều kiện dừng rồi đấy. Vậy nếu bây giờ mình tăng kích thước đầu vào lên gấp đôi thì sao nhỉ?',
    tip: 'Câu đầu khen vui vẻ, câu sau lên giọng gợi mở tự nhiên.',
  },
  {
    id: 'fein-002',
    category: 'fein_socratic',
    text: 'Câu trả lời của bạn rất sát với lời giảng trong video, nhưng hãy thử diễn đạt lại bằng lời riêng của bạn kèm một ví dụ thực tế ngắn nhé!',
  },
  {
    id: 'fein-003',
    category: 'fein_socratic',
    text: 'Khoan đã nào, bạn nhìn kỹ lại dấu của định thức khi mình đổi chỗ hai hàng liên tiếp trên ma trận nhé. Nó giữ nguyên hay đổi dấu nhỉ?',
  },
  {
    id: 'fein-004',
    category: 'fein_socratic',
    text: 'Đừng lo nếu chỗ này hơi rối! Mình vừa khoanh đỏ bước mấu chốt ngay trên bảng trắng để bạn dễ hình dung hơn rồi đấy.',
  },
  {
    id: 'fein-005',
    category: 'fein_socratic',
    text: 'Tuyệt vời! Ví dụ thực tế bạn vừa tự nghĩ ra cực kỳ thuyết phục. Chúng ta cùng mở khóa bảng tiếp theo ngay bây giờ nhé!',
  },
  {
    id: 'fein-006',
    category: 'fein_socratic',
    text: 'Ý tưởng chia đôi của bạn đi đúng hướng rồi! Chỉ còn một chi tiết nhỏ nữa thôi: khi hai con trỏ left và right chạm nhau thì vòng lặp dừng ở điều kiện nào?',
  },
  {
    id: 'fein-007',
    category: 'fein_socratic',
    text: 'Nếu bạn thấy phần kiến thức nền về Đệ quy hay Big-O hơi quên một chút, bấm vào thẻ nhắc lại bên dưới để xem nhanh ba mươi giây rồi quay lại đây nhé!',
  },

  // ==================== 5. SỐ ĐỌC, MÃ HỌC PHẦN & KÝ HIỆU ĐẶC BIỆT (115 CÂU ≈ 15 PHÚT STUDIO) ====================
  // Nhóm A (sp-001 .. sp-025): Mã học phần Bách Khoa & Mã môn đại học (MI1144E, MI1111, IT3011...)
  {
    id: 'sp-001',
    category: 'special_notation',
    text: 'Chào mừng các bạn đến với học phần Đại số tuyến tính mã số em ai một một bốn bốn i chương trình tiên tiến tại Bách Khoa.',
    tip: 'Mã gốc: MI1144E — Đọc đều nhịp "em ai một một bốn bốn i", không dính chữ.',
  },
  {
    id: 'sp-002',
    category: 'special_notation',
    text: 'Trước khi học sâu về không gian véc-tơ, sinh viên cần nắm vững kiến thức nền tảng của môn Giải tích một mã em ai một một một một.',
    tip: 'Mã gốc: MI1111 — Bốn âm "một một một một" đọc tách rõ từng tiếng đều đặn.',
  },
  {
    id: 'sp-003',
    category: 'special_notation',
    text: 'Hai học phần em ai một một một một và em ai một một bốn bốn i luôn đi song hành trong học kỳ đầu tiên của khối ngành kỹ thuật.',
    tip: 'Mã gốc: MI1111 & MI1144E.',
  },
  {
    id: 'sp-004',
    category: 'special_notation',
    text: 'Sang học kỳ hai, các bạn sẽ tiếp tục làm quen với Giải tích hai mã em ai một một hai một và Giải tích ba mã em ai một một ba một.',
    tip: 'Mã gốc: MI1121 & MI1131.',
  },
  {
    id: 'sp-005',
    category: 'special_notation',
    text: 'Đối với hệ chuẩn tiếng Việt, học phần Đại số có mã là em ai một một bốn một, còn hệ tiếng Anh tương ứng là em ai một một bốn bốn i.',
    tip: 'Mã gốc: MI1141 & MI1144E.',
  },
  {
    id: 'sp-006',
    category: 'special_notation',
    text: 'Môn Xác suất thống kê mã em ai hai không hai không cung cấp công cụ toán học thiết yếu cho cả Machine Learning lẫn Data Science.',
    tip: 'Mã gốc: MI2020.',
  },
  {
    id: 'sp-007',
    category: 'special_notation',
    text: 'Trong học phần Cấu trúc dữ liệu và giải thuật mã ai ti ba không một một, chúng ta sẽ tự tay cài đặt toàn bộ cây tìm kiếm nhị phân.',
    tip: 'Mã gốc: IT3011.',
  },
  {
    id: 'sp-008',
    category: 'special_notation',
    text: 'Phiên bản giảng dạy bằng tiếng Anh của môn Cấu trúc dữ liệu mang mã học phần ai ti ba không một một i với nội dung thực hành chuyên sâu.',
    tip: 'Mã gốc: IT3011E.',
  },
  {
    id: 'sp-009',
    category: 'special_notation',
    text: 'Sinh viên năm nhất thường bắt đầu làm quen với tư duy lập trình qua học phần Tin học đại cương mã ai ti một một một không.',
    tip: 'Mã gốc: IT1110.',
  },
  {
    id: 'sp-010',
    category: 'special_notation',
    text: 'Khi đăng ký môn Mạng máy tính mã ai ti ba không tám không, các bạn nhớ kiểm tra kỹ lịch thí nghiệm thực hành theo từng tuần.',
    tip: 'Mã gốc: IT3080.',
  },
  {
    id: 'sp-011',
    category: 'special_notation',
    text: 'Học phần Lập trình hướng đối tượng mã ai ti ba một không không i giúp bạn thành thạo các nguyên lý thiết kế phần mềm hiện đại.',
    tip: 'Mã gốc: IT3100E.',
  },
  {
    id: 'sp-012',
    category: 'special_notation',
    text: 'Ở năm thứ ba, môn Hệ quản trị cơ sở dữ liệu mã ai ti ba không chín không sẽ đi sâu vào tối ưu hóa truy vấn ét kiu eo.',
    tip: 'Mã gốc: IT3090 & SQL.',
  },
  {
    id: 'sp-013',
    category: 'special_notation',
    text: 'Đồ án Nhập môn trí tuệ nhân tạo mã ai ti ba một sáu không yêu cầu nhóm sinh viên cài đặt thuật toán tìm kiếm heuristic hoàn chỉnh.',
    tip: 'Mã gốc: IT3160.',
  },
  {
    id: 'sp-014',
    category: 'special_notation',
    text: 'Nếu theo định hướng phát triển ứng dụng di động, bạn có thể chọn học phần mã ai ti bốn bảy tám năm i trong học kỳ bảy.',
    tip: 'Mã gốc: IT4785E.',
  },
  {
    id: 'sp-015',
    category: 'special_notation',
    text: 'Các bạn khối Điện tử viễn thông sẽ gặp lại biến đổi Fourier trong học phần Tín hiệu và hệ thống mã i ti hai không một hai.',
    tip: 'Mã gốc: ET2012.',
  },
  {
    id: 'sp-016',
    category: 'special_notation',
    text: 'Hai học phần Vật lý đại cương một mã pi ếch một một một không và Vật lý đại cương hai mã pi ếch một một hai không dùng rất nhiều tích phân.',
    tip: 'Mã gốc: PH1110 & PH1120.',
  },
  {
    id: 'sp-017',
    category: 'special_notation',
    text: 'Trong môn Kỹ thuật điện mã i i hai không không không, số phức giúp đơn giản hóa đáng kể việc giải mạch điện xoay chiều ba pha.',
    tip: 'Mã gốc: EE2000.',
  },
  {
    id: 'sp-018',
    category: 'special_notation',
    text: 'Bên cạnh các môn chuyên ngành, sinh viên còn hoàn thành học phần Kinh tế chính trị mã ét ét ếch một một ba một trong năm đầu.',
    tip: 'Mã gốc: SSH1131.',
  },
  {
    id: 'sp-019',
    category: 'special_notation',
    text: 'Học phần Quản trị học đại cương mã i em một không một không trang bị kỹ năng lập kế hoạch và quản trị dự án chuyển đổi số.',
    tip: 'Mã gốc: EM1010.',
  },
  {
    id: 'sp-020',
    category: 'special_notation',
    text: 'Môn Hóa học đại cương mã xi ếch một không một năm và Cơ học kỹ thuật mã em i hai không một một đều có bài kiểm tra giữa kỳ.',
    tip: 'Mã gốc: CH1015 & ME2011.',
  },
  {
    id: 'sp-021',
    category: 'special_notation',
    text: 'Trên hệ thống câu lạc bộ sô đi tếch, khóa học thử nghiệm mang mã đi ét ây không một mở hoàn toàn miễn phí cho mọi sinh viên.',
    tip: 'Mã gốc: CLB SoDiTEC & DSA01.',
  },
  {
    id: 'sp-022',
    category: 'special_notation',
    text: 'Nhiều trường đại học quốc tế ký hiệu môn Nhập môn khoa học máy tính là xi ét một không một hoặc xi ét năm mươi.',
    tip: 'Mã gốc: CS101 & CS50.',
  },
  {
    id: 'sp-023',
    category: 'special_notation',
    text: 'Khi tra cứu đề cương em ai một một bốn bốn i trên web, bạn sẽ thấy danh sách hai mươi tư bài giảng bảng trắng ngắn gọn.',
    tip: 'Mã gốc: MI1144E & 24 bài giảng.',
  },
  {
    id: 'sp-024',
    category: 'special_notation',
    text: 'Mỗi mã số sinh viên như hai không hai hai năm một hai ba hay hai không hai bốn một không không tám đều được đọc tách từng chữ số.',
    tip: 'Mã gốc: MSSV 20225123 & 20241008.',
  },
  {
    id: 'sp-025',
    category: 'special_notation',
    text: 'Bạn chỉ cần gõ mã em ai một một một một hoặc ai ti ba không một một vào thanh tìm kiếm là Fein sẽ mở đúng lộ trình ôn tập ngay.',
    tip: 'Mã gốc: MI1111 & IT3011.',
  },

  // Nhóm B (sp-026 .. sp-055): Số đếm hàng trăm, nghìn (1000..9000), vạn, triệu, tỷ, linh/mốt/tư/lăm, lũy thừa 2 & năm
  {
    id: 'sp-026',
    category: 'special_notation',
    text: 'Học kỳ này có hơn một nghìn sinh viên đăng ký tham gia chuỗi bài giảng tương tác trực tuyến của câu lạc bộ.',
    tip: 'Số gốc: 1000 → một nghìn.',
  },
  {
    id: 'sp-027',
    category: 'special_notation',
    text: 'Khi kích thước đầu vào tăng từ một trăm lên một nghìn rồi mười nghìn phần tử, thuật toán bậc hai bắt đầu chậm đi rõ rệt.',
    tip: 'Số gốc: 100 → 1000 → 10.000.',
  },
  {
    id: 'sp-028',
    category: 'special_notation',
    text: 'Hai mũ mười bằng đúng một nghìn không trăm hai mươi tư, một con số cực kỳ quen thuộc trong khoa học máy tính.',
    tip: 'Số gốc: 2^10 = 1024.',
  },
  {
    id: 'sp-029',
    category: 'special_notation',
    text: 'Nếu nhân đôi tiếp, ta lần lượt thu được hai nghìn không trăm bốn mươi tám và bốn nghìn không trăm linh sáu — khoan, chính xác là bốn nghìn không trăm chín mươi sáu!',
    tip: 'Số gốc: 2048 & 4096 (luyện nhịp linh / chín mươi sáu tự nhiên).',
  },
  {
    id: 'sp-030',
    category: 'special_notation',
    text: 'Các mốc lũy thừa cơ bản gồm sáu mươi tư, một trăm hai mươi tám, hai trăm năm mươi sáu và năm trăm mười hai.',
    tip: 'Số gốc: 64, 128, 256, 512.',
  },
  {
    id: 'sp-031',
    category: 'special_notation',
    text: 'Thanh ghi mười sáu bit không dấu biểu diễn được sáu mươi lăm nghìn năm trăm ba mươi sáu trạng thái khác nhau từ không đến sáu mươi lăm nghìn năm trăm ba mươi lăm.',
    tip: 'Số gốc: 16-bit, 65.536 & 65.535.',
  },
  {
    id: 'sp-032',
    category: 'special_notation',
    text: 'Mô hình giọng nói nền tảng được huấn luyện trên sáu nghìn giờ âm thanh sạch trước khi tinh chỉnh thêm hai trăm vòng lặp.',
    tip: 'Số gốc: 6.000 giờ & 200 epochs.',
  },
  {
    id: 'sp-033',
    category: 'special_notation',
    text: 'Với một triệu phần tử đã sắp xếp tăng dần, tìm kiếm tuyến tính tốn tới một triệu phép so sánh trong trường hợp xấu nhất.',
    tip: 'Số gốc: 1.000.000.',
  },
  {
    id: 'sp-034',
    category: 'special_notation',
    text: 'Trong các bài toán lập trình thi đấu, kết quả thường được lấy phần dư cho một tỷ không trăm linh bảy để tránh tràn số nguyên.',
    tip: 'Số gốc: 1.000.000.007 (hoặc 1 tỷ linh 7).',
  },
  {
    id: 'sp-035',
    category: 'special_notation',
    text: 'Cụ thể hơn, hằng số một nghìn không trăm linh năm và một nghìn không trăm linh chín đều chứa chữ linh ở hàng chục.',
    tip: 'Số gốc: 1005 & 1009 (luyện "không trăm linh").',
  },
  {
    id: 'sp-036',
    category: 'special_notation',
    text: 'Hãy phân biệt thật chuẩn cách đọc mười lăm, hai mươi lăm, năm mươi lăm với số năm đứng ở đầu câu.',
    tip: 'Số gốc: 15, 25, 55, 5 (quy tắc năm / lăm).',
  },
  {
    id: 'sp-037',
    category: 'special_notation',
    text: 'Tương tự như vậy, ta đọc là hai mươi mốt, ba mươi tư, bốn mươi mốt và chín mươi tư thay vì đọc một hay bốn cứng nhắc.',
    tip: 'Số gốc: 21, 34, 41, 94 (quy tắc mốt / tư).',
  },
  {
    id: 'sp-038',
    category: 'special_notation',
    text: 'Năm học hai nghìn không trăm hai mươi lăm và hai nghìn không trăm hai mươi sáu đánh dấu bước chuyển đổi số mạnh mẽ của câu lạc bộ.',
    tip: 'Số gốc: 2025 & 2026.',
  },
  {
    id: 'sp-039',
    category: 'special_notation',
    text: 'Giai đoạn từ năm hai nghìn không trăm hai mươi tư đến năm hai nghìn không trăm ba mươi ưu tiên phát triển hạ tầng đám mây xanh.',
    tip: 'Số gốc: 2024 – 2030.',
  },
  {
    id: 'sp-040',
    category: 'special_notation',
    text: 'Mỗi bài giảng chỉ kéo dài khoảng mười hai đến mười lăm phút nhưng cô đọng tương đương bốn mươi lăm phút ghi chép truyền thống.',
    tip: 'Số gốc: 12–15 phút & 45 phút.',
  },
  {
    id: 'sp-041',
    category: 'special_notation',
    text: 'Bộ dữ liệu thu âm gồm bốn trăm năm mươi tư câu chất lượng phòng thu, tổng thời lượng hơn sáu mươi ba phút liên tục.',
    tip: 'Số gốc: 454 câu & 63 phút.',
  },
  {
    id: 'sp-042',
    category: 'special_notation',
    text: 'Khi mở rộng lên một nghìn năm trăm hoặc hai nghìn năm trăm câu đọc, độ tự nhiên của giọng nói càng tiệm cận người thật.',
    tip: 'Số gốc: 1.500 & 2.500.',
  },
  {
    id: 'sp-043',
    category: 'special_notation',
    text: 'Hệ thống giới hạn mỗi tin nhắn tối đa một nghìn hai trăm ký tự để thời gian phản hồi giọng nói luôn dưới hai giây.',
    tip: 'Số gốc: 1.200 ký tự & 2 giây.',
  },
  {
    id: 'sp-044',
    category: 'special_notation',
    text: 'Giả sử máy chủ xử lý ba nghìn sáu trăm yêu cầu trong một giờ, tức là trung bình đúng một yêu cầu mỗi giây.',
    tip: 'Số gốc: 3.600 yêu cầu.',
  },
  {
    id: 'sp-045',
    category: 'special_notation',
    text: 'Một ngày có tám mươi sáu nghìn bốn trăm giây, con số thường dùng khi thiết lập thời gian sống cho bộ nhớ đệm.',
    tip: 'Số gốc: 86.400 giây.',
  },
  {
    id: 'sp-046',
    category: 'special_notation',
    text: 'Trong thí nghiệm này, chúng ta lấy mẫu ngẫu nhiên bảy trăm năm mươi quan sát cho tập huấn luyện và hai trăm năm mươi quan sát cho tập kiểm thử.',
    tip: 'Số gốc: 750 & 250.',
  },
  {
    id: 'sp-047',
    category: 'special_notation',
    text: 'Ma trận thưa kích thước mười nghìn nhân mười nghìn thực chất chỉ lưu khoảng ba mươi nghìn phần tử khác không.',
    tip: 'Số gốc: 10.000 x 10.000 & 30.000.',
  },
  {
    id: 'sp-048',
    category: 'special_notation',
    text: 'Cổng mạng mặc định ba nghìn một trăm sáu mươi bảy và cổng tám nghìn không trăm tám mươi được mở sẵn cho môi trường phát triển.',
    tip: 'Số gốc: 3167 & 8080.',
  },
  {
    id: 'sp-049',
    category: 'special_notation',
    text: 'Mã phản hồi hai trăm báo hiệu thành công, mã bốn trăm linh bốn là không tìm thấy, còn mã năm trăm là lỗi nội bộ máy chủ.',
    tip: 'Số gốc: HTTP 200, 404, 500.',
  },
  {
    id: 'sp-050',
    category: 'special_notation',
    text: 'Tổng cộng năm mươi hai trên năm mươi hai bài kiểm thử tự động đã vượt qua hoàn toàn trước khi bản cập nhật được đẩy lên đám mây.',
    tip: 'Số gốc: 52/52.',
  },
  {
    id: 'sp-051',
    category: 'special_notation',
    text: 'Từ con số không tròn trĩnh ban đầu, chỉ sau mười tám tháng câu lạc bộ đã số hóa hơn một trăm hai mươi chuyên đề học thuật.',
    tip: 'Số gốc: 0, 18 tháng, 120 chuyên đề.',
  },
  {
    id: 'sp-052',
    category: 'special_notation',
    text: 'Nếu chia đều chín trăm câu hỏi vào ba mươi đề luyện tập, mỗi đề sẽ gồm đúng ba mươi câu trắc nghiệm khách quan.',
    tip: 'Số gốc: 900, 30, 30.',
  },
  {
    id: 'sp-053',
    category: 'special_notation',
    text: 'Ở bước thứ mười chín và bước thứ hai mươi, sai số hội tụ giảm xuống nhỏ hơn một phần một triệu.',
    tip: 'Số gốc: 19, 20, 1/1.000.000.',
  },
  {
    id: 'sp-054',
    category: 'special_notation',
    text: 'Hàng đợi ưu tiên hiện chứa một trăm linh một tác vụ đang chờ và bảy mươi tám tác vụ đã hoàn tất xử lý.',
    tip: 'Số gốc: 101 & 78.',
  },
  {
    id: 'sp-055',
    category: 'special_notation',
    text: 'Nhờ kiến trúc tiết kiệm tài nguyên, chi phí vận hành cho năm nghìn lượt học mỗi tháng chỉ tương đương vài cốc cà phê.',
    tip: 'Số gốc: 5.000 lượt.',
  },

  // Nhóm C (sp-056 .. sp-075): Số thập phân, Phần trăm, Số âm, Khoảng giá trị & Phân số
  {
    id: 'sp-056',
    category: 'special_notation',
    text: 'Hằng số pi xấp xỉ bằng ba phẩy mười bốn, còn cơ số lô-ga-rít tự nhiên e xấp xỉ bằng hai phẩy bảy mươi mốt.',
    tip: 'Số gốc: 3,14 & 2,71.',
  },
  {
    id: 'sp-057',
    category: 'special_notation',
    text: 'Khi huấn luyện mạng nơ-ron, hệ số learning rate thường được khởi tạo ở mức không phẩy không không một hoặc không phẩy không không không năm.',
    tip: 'Số gốc: 0.001 & 0.0005.',
  },
  {
    id: 'sp-058',
    category: 'special_notation',
    text: 'Ở mức ý nghĩa thống kê không phẩy không năm, tức là độ tin cậy chín mươi lăm phần trăm, ta bác bỏ giả thuyết không.',
    tip: 'Số gốc: 0,05 & 95%.',
  },
  {
    id: 'sp-059',
    category: 'special_notation',
    text: 'Mô hình phân loại đạt độ chính xác chín mươi tám phẩy năm phần trăm trên tập huấn luyện và chín mươi bảy phẩy hai phần trăm trên tập kiểm định.',
    tip: 'Số gốc: 98.5% & 97.2%.',
  },
  {
    id: 'sp-060',
    category: 'special_notation',
    text: 'Không gian học tập xanh loại bỏ một trăm phần trăm giấy tờ in ấn và vận hành bền bỉ hai mươi tư trên bảy cho sinh viên.',
    tip: 'Số gốc: 100% & 24/7.',
  },
  {
    id: 'sp-061',
    category: 'special_notation',
    text: 'Mức âm lượng thu âm lý tưởng nằm trong vùng vàng từ âm mười sáu đê xi ben đến âm sáu đê xi ben trên thang đo chuẩn.',
    tip: 'Số gốc: -16 dB đến -6 dB.',
  },
  {
    id: 'sp-062',
    category: 'special_notation',
    text: 'Nền phòng yên tĩnh tiêu chuẩn cần đạt dưới âm bốn mươi tám đê xi ben để không lọt tiếng quạt gió vào bản thu.',
    tip: 'Số gốc: < -48 dB.',
  },
  {
    id: 'sp-063',
    category: 'special_notation',
    text: 'Bạn hãy đặt đầu micro cách miệng từ mười đến mười lăm xăng ti mét và xoay chếch góc ba mươi độ để triệt tiếng bật hơi.',
    tip: 'Số gốc: 10–15 cm & 30°.',
  },
  {
    id: 'sp-064',
    category: 'special_notation',
    text: 'Chỉ cần ngừng nói khoảng không phẩy tám giây là trợ lý Fein tự động nhận diện xong câu hỏi và phản hồi ngay lập tức.',
    tip: 'Số gốc: 0.8s.',
  },
  {
    id: 'sp-065',
    category: 'special_notation',
    text: 'Tổng độ trễ từ lúc bạn dứt lời tới khi Fein cất tiếng trả lời chỉ dao động quanh mức một phẩy tám đến hai phẩy hai giây.',
    tip: 'Số gốc: 1.8 – 2.2s.',
  },
  {
    id: 'sp-066',
    category: 'special_notation',
    text: 'Xác suất xuất hiện mặt ngửa của đồng xu cân đối là một trên hai, tương ứng với không phẩy năm hay năm mươi phần trăm.',
    tip: 'Số gốc: 1/2, 0.5, 50%.',
  },
  {
    id: 'sp-067',
    category: 'special_notation',
    text: 'Nếu trọng số trung bình trượt lấy hệ số không phẩy chín chín chín, mô hình sẽ mượt hơn rất nhiều so với trọng số tức thời.',
    tip: 'Số gốc: EMA 0.999.',
  },
  {
    id: 'sp-068',
    category: 'special_notation',
    text: 'Nghiệm thứ nhất của phương trình bậc hai là âm hai phẩy năm, còn nghiệm thứ hai là dương ba phẩy bảy mươi lăm.',
    tip: 'Số gốc: -2.5 & +3.75.',
  },
  {
    id: 'sp-069',
    category: 'special_notation',
    text: 'Tốc độ phát mặc định là một phẩy không, nhưng người học có thể tăng lên một phẩy hai mươi lăm hoặc một phẩy năm khi ôn tập nhanh.',
    tip: 'Số gốc: 1.0x, 1.25x, 1.5x.',
  },
  {
    id: 'sp-070',
    category: 'special_notation',
    text: ' Tỷ lệ nén dữ liệu đạt ba trên tư dung lượng gốc mà vẫn bảo toàn chín mươi chín phẩy chín phần trăm chất lượng âm thanh.',
    tip: 'Số gốc: 3/4 & 99.9%.',
  },
  {
    id: 'sp-071',
    category: 'special_notation',
    text: 'Trong khoảng từ không đến một, hàm sigmoid biến đổi mượt mọi giá trị thực từ âm vô cùng tới dương vô cùng.',
    tip: 'Số gốc: [0, 1] & (-∞, +∞).',
  },
  {
    id: 'sp-072',
    category: 'special_notation',
    text: 'Khi hệ số tương quan tiến gần tới âm một hoặc dương một, hai biến ngẫu nhiên có quan hệ tuyến tính rất chặt chẽ.',
    tip: 'Số gốc: -1 & +1.',
  },
  {
    id: 'sp-073',
    category: 'special_notation',
    text: 'Sai số tuyệt đối trung bình giảm từ bốn phẩy không tám xuống chỉ còn không phẩy mười chín sau năm mươi vòng huấn luyện.',
    tip: 'Số gốc: 4.08 → 0.19.',
  },
  {
    id: 'sp-074',
    category: 'special_notation',
    text: 'Chúng ta dành năm mươi lăm phần trăm thời lượng cho câu song ngữ, ba mươi lăm phần trăm cho tiếng Anh và mười phần trăm cho ký hiệu đặc biệt.',
    tip: 'Số gốc: 55%, 35%, 10%.',
  },
  {
    id: 'sp-075',
    category: 'special_notation',
    text: 'Chỉ với từ ba đến sáu giờ thu âm chuẩn phòng thu, giọng nói nhân tạo đã giữ trọn màu âm tự nhiên của người giảng.',
    tip: 'Số gốc: 3–6 giờ.',
  },

  // Nhóm D (sp-076 .. sp-095): Biểu thức Toán, Chỉ số dưới, Ma trận & Độ phức tạp Big-O
  {
    id: 'sp-076',
    category: 'special_notation',
    text: 'Xét phương trình tuyến tính ba ích một cộng hai ích hai trừ năm ích ba bằng mười hai trên tập số thực.',
    tip: 'Công thức gốc: 3x1 + 2x2 - 5x3 = 12.',
  },
  {
    id: 'sp-077',
    category: 'special_notation',
    text: 'Ta tìm hai hằng số dương xi một và xi hai cùng ngưỡng en không sao cho bất đẳng thức tiệm cận luôn đúng với mọi en lớn hơn hoặc bằng en không.',
    tip: 'Công thức gốc: c1, c2, n0, n >= n0.',
  },
  {
    id: 'sp-078',
    category: 'special_notation',
    text: 'Đa thức đặc trưng của ma trận vuông cấp hai có hai giá trị riêng phân biệt là lambda một bằng ba và lambda hai bằng âm một.',
    tip: 'Công thức gốc: λ1 = 3, λ2 = -1.',
  },
  {
    id: 'sp-079',
    category: 'special_notation',
    text: 'Phép nhân hai ma trận vuông kích thước en nhân en theo định nghĩa cổ điển cần tới en lập phương phép nhân vô hướng.',
    tip: 'Công thức gốc: n × n & n^3.',
  },
  {
    id: 'sp-080',
    category: 'special_notation',
    text: 'Nhờ cấu trúc bảng băm, thao tác tra cứu khóa giảm từ O of n xuống trung bình chỉ còn O of one trong thực tế.',
    tip: 'Công thức gốc: O(n) → O(1).',
  },
  {
    id: 'sp-081',
    category: 'special_notation',
    text: 'Các thuật toán sắp xếp dựa trên phép so sánh như Merge Sort và Heap Sort đều đạt cận dưới tối ưu là O of n log n.',
    tip: 'Công thức gốc: O(n log n).',
  },
  {
    id: 'sp-082',
    category: 'special_notation',
    text: 'Ngược lại, hai vòng lặp lồng nhau duyệt qua toàn bộ cặp phần tử sẽ có độ phức tạp thời gian là O of n squared.',
    tip: 'Công thức gốc: O(n^2).',
  },
  {
    id: 'sp-083',
    category: 'special_notation',
    text: 'Thuật toán đệ quy quay lui vét cạn tập con chưa tối ưu sẽ bùng nổ tổ hợp lên mức O of two to the n.',
    tip: 'Công thức gốc: O(2^n).',
  },
  {
    id: 'sp-084',
    category: 'special_notation',
    text: 'Mỗi lần chặt nhị phân loại bỏ đúng một nửa không gian tìm kiếm, nên số bước lặp tăng cực chậm theo hàm O of log n.',
    tip: 'Công thức gốc: O(log n).',
  },
  {
    id: 'sp-085',
    category: 'special_notation',
    text: 'Giả sử véc-tơ iu bằng tổ hợp tuyến tính an-pha nhân vi một cộng bê-ta nhân vi hai trong không gian ba chiều.',
    tip: 'Công thức gốc: u = α·v1 + β·v2.',
  },
  {
    id: 'sp-086',
    category: 'special_notation',
    text: 'Khi định thức của ma trận ây khác không, ma trận nghịch đảo của ây tồn tại duy nhất và hệ phương trình ây ích bằng bi có nghiệm duy nhất.',
    tip: 'Công thức gốc: det(A) ≠ 0, Ax = b.',
  },
  {
    id: 'sp-087',
    category: 'special_notation',
    text: 'Theo định lý số chiều, tổng của rank và nullity luôn bằng đúng số cột en của ma trận biến đổi tuyến tính.',
    tip: 'Công thức gốc: rank(A) + nullity(A) = n.',
  },
  {
    id: 'sp-088',
    category: 'special_notation',
    text: 'Phân rã giá trị suy biến ét vi đi tách một ma trận bất kỳ thành tích của ba ma trận trực giao và đường chéo.',
    tip: 'Ký hiệu gốc: SVD (Singular Value Decomposition).',
  },
  {
    id: 'sp-089',
    category: 'special_notation',
    text: 'Thuật toán giảm chiều dữ liệu pi xi ây giữ lại các thành phần chính mang phương sai lớn nhất của tập dữ liệu.',
    tip: 'Ký hiệu gốc: PCA (Principal Component Analysis).',
  },
  {
    id: 'sp-090',
    category: 'special_notation',
    text: 'Hai chiến lược duyệt đồ thị kinh điển là duyệt theo chiều rộng bi ép ét và duyệt theo chiều sâu đi ép ét.',
    tip: 'Ký hiệu gốc: BFS & DFS.',
  },
  {
    id: 'sp-091',
    category: 'special_notation',
    text: 'Cây nhị phân tìm kiếm cân bằng ây vi eo tự động xoay nút khi độ lệch chiều cao vượt quá một đơn vị.',
    tip: 'Ký hiệu gốc: AVL & BST.',
  },
  {
    id: 'sp-092',
    category: 'special_notation',
    text: 'Tổng xích-ma của y chạy từ một đến en của y bình phương bằng en nhân en cộng một nhân hai en cộng một tất cả trên sáu.',
    tip: 'Công thức gốc: Σ i^2 = n(n+1)(2n+1)/6.',
  },
  {
    id: 'sp-093',
    category: 'special_notation',
    text: 'Căn bậc hai của hai là một số vô tỉ xấp xỉ bằng một phẩy bốn mươi mốt, không thể viết dưới dạng phân số tối giản.',
    tip: 'Công thức gốc: √2 ≈ 1.41.',
  },
  {
    id: 'sp-094',
    category: 'special_notation',
    text: 'Với mười mũ sáu phép tính mỗi giây, một chương trình độ phức tạp mười mũ chín bước sẽ mất tới một nghìn giây để chạy xong.',
    tip: 'Công thức gốc: 10^6, 10^9, 1000s.',
  },
  {
    id: 'sp-095',
    category: 'special_notation',
    text: 'Trong quy hoạch động đi pi, trạng thái ép tại y được tính trực tiếp từ ép tại y trừ một cộng ép tại y trừ hai.',
    tip: 'Công thức gốc: DP, f[i] = f[i-1] + f[i-2].',
  },

  // Nhóm E (sp-096 .. sp-115): Từ viết tắt Công nghệ, Phần cứng GPU/Cloud, Đơn vị & Tiếng Anh số học
  {
    id: 'sp-096',
    category: 'special_notation',
    text: 'Trợ lý ây ai Fein kết nối trực tiếp qua cổng ây pi ai tới máy chủ gi pi iu eo bốn có hai mươi tư ghi ga bai bộ nhớ.',
    tip: 'Ký hiệu gốc: AI, API, GPU L4, 24GB.',
  },
  {
    id: 'sp-097',
    category: 'special_notation',
    text: 'Khi huấn luyện mô hình lớn trên gi pi iu ây một trăm hoặc ếch một trăm, định dạng bi ép mười sáu giúp tăng gấp đôi tốc độ tính toán.',
    tip: 'Ký hiệu gốc: GPU A100, H100, bf16.',
  },
  {
    id: 'sp-098',
    category: 'special_notation',
    text: 'Tất cả tệp âm thanh em pi ba và bản thu chuẩn bốn mươi tám ki lô héc đều được lưu trữ trên đám mây cờ lao phờ le a hai.',
    tip: 'Ký hiệu gốc: MP3, 48kHz, Cloudflare R2.',
  },
  {
    id: 'sp-099',
    category: 'special_notation',
    text: 'Chỉ cần tải lên một tệp đề cương pi đi ép, hệ thống eo em ét sẽ tự động chia thành hai mươi lăm bài giảng bảng trắng sáu mươi ép pi ét.',
    tip: 'Ký hiệu gốc: PDF, LMS, 25 bài, 60fps.',
  },
  {
    id: 'sp-100',
    category: 'special_notation',
    text: 'Micro thu âm pi đi hai trăm ích kết nối qua cổng iu ét bi đi kèm bộ lọc thông cao bảy mươi lăm héc cực kỳ trong trẻo.',
    tip: 'Ký hiệu gốc: PD200X, USB, 75Hz.',
  },
  {
    id: 'sp-101',
    category: 'special_notation',
    text: 'Sinh viên đăng nhập một chạm bằng tài khoản ét ét ô Bách Khoa qua giao thức bảo mật ếch ti ti pi ét và mã thông báo giây đắp bồ iu ti.',
    tip: 'Ký hiệu gốc: SSO, HTTPS, JWT.',
  },
  {
    id: 'sp-102',
    category: 'special_notation',
    text: 'Kết hợp mô hình ngôn ngữ lớn eo eo em với công nghệ chuyển văn bản thành giọng nói ti ti ét và nhận dạng giọng nói ét ti ti tạo nên trải nghiệm đối thoại tự nhiên.',
    tip: 'Ký hiệu gốc: LLM, TTS, STT.',
  },
  {
    id: 'sp-103',
    category: 'special_notation',
    text: 'Trên một máy chủ bốn xi pi iu và mười sáu ghi ga bai ram, cơ sở dữ liệu có thể phục vụ hàng nghìn kết nối đồng thời với độ trễ tám mươi lăm mi li giây.',
    tip: 'Ký hiệu gốc: 4 CPU, 16GB RAM, 85ms.',
  },
  {
    id: 'sp-104',
    category: 'special_notation',
    text: 'Linh vật sâu xanh ba đê của câu lạc bộ công nghệ thông tin hiển thị sắc nét trên cả màn hình bốn ca lẫn điện thoại di động.',
    tip: 'Ký hiệu gốc: 3D, CLB CNTT, 4K.',
  },
  {
    id: 'sp-105',
    category: 'special_notation',
    text: 'Bản cập nhật phiên bản vi năm loại bỏ hoàn toàn hiện tượng rè tiếng ở tần số bốn mươi bốn phẩy một ki lô héc và hai mươi bốn ki lô héc.',
    tip: 'Ký hiệu gốc: v5, 44.1kHz, 24kHz.',
  },
  {
    id: 'sp-106',
    category: 'special_notation',
    text: 'In course em eye one one four four ee, over one thousand students practice linear transformations on interactive whiteboards every week.',
    tip: 'English gốc: Course MI1144E, 1000 students.',
  },
  {
    id: 'sp-107',
    category: 'special_notation',
    text: 'Similarly, calculus course em eye one one one one covers limits, derivatives, and integrals across fifteen structured modules.',
    tip: 'English gốc: Course MI1111, 15 modules.',
  },
  {
    id: 'sp-108',
    category: 'special_notation',
    text: 'Two to the power of ten equals one thousand and twenty four, whereas two to the power of twenty exceeds one million.',
    tip: 'English gốc: 2^10 = 1024, 2^20 > 1,000,000.',
  },
  {
    id: 'sp-109',
    category: 'special_notation',
    text: 'Our bilingual speech model achieves ninety nine point five percent intelligibility with a first-clause latency under nine hundred milliseconds.',
    tip: 'English gốc: 99.5% & < 900ms.',
  },
  {
    id: 'sp-110',
    category: 'special_notation',
    text: 'Between two thousand twenty five and two thousand twenty six, more than ten thousand lecture slides were converted into zero-paper animations.',
    tip: 'English gốc: 2025–2026, 10,000 slides.',
  },
  {
    id: 'sp-111',
    category: 'special_notation',
    text: 'When the input size grows from five hundred to fifty thousand elements, an O of n log n algorithm remains remarkably fast.',
    tip: 'English gốc: 500 → 50,000, O(n log n).',
  },
  {
    id: 'sp-112',
    category: 'special_notation',
    text: 'With sixteen gigabytes of memory and forty eight kilohertz studio audio, every subtle consonant and vowel transition stays crystal clear.',
    tip: 'English gốc: 16GB & 48kHz.',
  },
  {
    id: 'sp-113',
    category: 'special_notation',
    text: 'In data structures course eye tee three zero one one, we compare binary search trees, hash tables, and priority queues.',
    tip: 'English gốc: Course IT3011.',
  },
  {
    id: 'sp-114',
    category: 'special_notation',
    text: 'Setting the learning rate to zero point zero zero one for two hundred epochs prevents gradient explosion during fine-tuning.',
    tip: 'English gốc: 0.001 & 200 epochs.',
  },
  {
    id: 'sp-115',
    category: 'special_notation',
    text: 'Tổng kết lại, từ con số một nghìn đến các mã học phần như em ai một một bốn bốn i hay em ai một một một một, Fein đều phát âm trôi chảy và chuẩn xác!',
    tip: 'Tổng kết 15 phút: 1000, MI1144E, MI1111!',
  },
];
