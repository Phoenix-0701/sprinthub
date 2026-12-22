/**
 * Nội dung các trang tĩnh mà footer trỏ tới. Con số ở đây (giữ chỗ 30 phút, link 24 giờ/30 phút,
 * khiếu nại mặc định 48 giờ, biên lai 5 MB) lấy từ sprinthub-server; đổi bên đó thì sửa ở đây.
 */
export type DocSection = { id: string; title: string; body?: readonly string[]; qa?: { q: string; a: string }[] };

const BIB = { q: "BIB là gì?", a: "Số áo của bạn trong giải. Dán trước ngực, không đổi cho người khác." };
const TIMES = { q: "Gun Time và Chip Time khác nhau thế nào?", a: "Gun Time tính từ lúc súng lệnh nổ, dùng để xếp hạng chung cuộc và trao giải top đầu. Chip Time tính từ lúc chính bạn bước qua thảm Start, dùng cho hạng nhóm tuổi và là thành tích cá nhân của bạn." };
const COT = { q: "COT là gì?", a: "Giờ đóng cửa của mỗi trạm, tính từ lúc wave của bạn xuất phát. Qua giờ này bạn có thể phải dừng cuộc đua." };
const KIT = { q: "Race-kit nhận ở đâu?", a: "Tại quầy của ban tổ chức trước ngày chạy, gồm BIB và chip. Mang mã QR trong tài khoản đến để nhận." };

/** Bốn câu cho người mới, hiện ở trang chủ. */
export const FIRST_TIMER = [BIB, TIMES, COT, KIT];

export const HELP: DocSection[] = [
  {
    id: "dang-ky", title: "Đăng ký giải", qa: [
      { q: "Tôi đăng ký một giải như thế nào?", a: "Tạo tài khoản, xác minh email, mở trang giải rồi chọn cự ly và điền thông tin. Với giải có lệ phí, suất của bạn được giữ 30 phút để thanh toán." },
      { q: "Quá 30 phút mà tôi chưa thanh toán thì sao?", a: "Suất được trả lại cho người khác. Bạn có thể đăng ký lại nếu giải còn mở và còn chỗ." },
      { q: "Người chưa đủ 18 tuổi có đăng ký được không?", a: "Được, nếu cự ly nhận độ tuổi đó. Khi đăng ký cần điền thông tin người giám hộ." },
    ],
  },
  {
    id: "thanh-toan", title: "Thanh toán lệ phí", qa: [
      { q: "Tôi trả lệ phí bằng cách nào?", a: "Chuyển khoản vào tài khoản ngân hàng của ban tổ chức hiện ở bước thanh toán, rồi tải ảnh biên lai lên (PNG, JPEG hoặc WebP, tối đa 5 MB). Nhập đúng số tiền và nội dung để ban tổ chức đối soát." },
      { q: "Khi nào đơn của tôi được duyệt?", a: "Sau khi ban tổ chức đối soát biên lai. Khi được duyệt, bạn nhận thông báo và số BIB hiện trong mục Giải của tôi." },
      { q: "Tôi muốn hủy đơn hoặc xin hoàn tiền thì làm gì?", a: "SprintHub không giữ lệ phí nên không hoàn tiền thay ban tổ chức. Hãy liên hệ ban tổ chức theo thông tin trên trang giải. Mỗi giải có quy định hoàn phí riêng." },
    ],
  },
  {
    id: "race-kit", title: "Nhận race-kit", qa: [
      KIT,
      { q: "Đi nhận race-kit cần mang gì?", a: "Mã QR trong mục Giải của tôi và giấy tờ tùy thân. Không gửi mã QR cho người lạ." },
      BIB,
    ],
  },
  {
    id: "ket-qua", title: "Ngày chạy và kết quả", qa: [
      { q: "Tôi theo dõi người thân trên đường chạy bằng cách nào?", a: "Vào Tra cứu BIB, chọn giải và nhập số BIB. Không cần tài khoản. Trang chỉ hiện các mốc đã được ghi nhận." },
      TIMES,
      COT,
      { q: "Kết quả của tôi sai thì làm gì?", a: "Mở mục Kết quả và chứng nhận rồi bấm Gửi khiếu nại, kèm ảnh hoặc tệp đồng hồ nếu có. Mỗi giải tự đặt thời hạn, mặc định là 48 giờ sau khi công bố kết quả." },
      { q: "Khi nào tôi tải được chứng nhận?", a: "Sau khi ban tổ chức công bố kết quả và tạo chứng nhận. Chứng nhận nằm trong mục Kết quả và chứng nhận." },
    ],
  },
  {
    id: "to-chuc", title: "Tổ chức giải", qa: [
      { q: "Tôi bắt đầu tổ chức một giải từ đâu?", a: "Khi tạo tài khoản, chọn vai trò Tổ chức giải chạy. Sau đó vào Trang quản lý, tạo giải, khai báo cự ly, trạm, wave và tải hồ sơ của giải lên." },
      { q: "Tài khoản vận động viên có chuyển thành ban tổ chức được không?", a: "Hiện chưa. Vai trò ban tổ chức được chọn lúc tạo tài khoản, nên bạn cần tạo tài khoản mới bằng một email khác." },
      { q: "Lệ phí của vận động viên về đâu?", a: "Về thẳng tài khoản ngân hàng bạn khai báo khi thiết lập giải. Bạn đối soát biên lai rồi duyệt đơn trong mục Đăng ký và BIB." },
      { q: "Nhân viên quầy và trạm vào hệ thống thế nào?", a: "Ban tổ chức mời qua email ở mục Nhân sự, phân quyền. Người được mời bấm đường dẫn trong thư để nhận nhiệm vụ." },
    ],
  },
  {
    id: "tai-khoan", title: "Tài khoản", qa: [
      { q: "Tôi không nhận được email xác minh?", a: "Hãy xem cả thư mục spam, rồi bấm Gửi lại email. Đường dẫn xác minh có hiệu lực 24 giờ." },
      { q: "Tôi quên mật khẩu?", a: "Bấm Quên mật khẩu ở trang đăng nhập. Đường dẫn đặt lại mật khẩu có hiệu lực 30 phút." },
    ],
  },
];

/** Đổi cùng organizerTermsVersion ở sprinthub-server/src/races/organizer-terms.ts khi sửa nội dung. */
export const ORGANIZER_TERMS = [
  "Ban tổ chức tự tạo và tự duyệt giải trên SprintHub. SprintHub chỉ cung cấp công cụ, không thẩm định, không cấp phép và không bảo lãnh cho giải chạy.",
  "Hồ sơ và minh chứng (proof) đã được cơ quan có thẩm quyền xác nhận mà Ban tổ chức tải lên phải là bản thật, đúng và đầy đủ. Ban tổ chức không được làm giả, sửa đổi hay dùng văn bản của giải khác.",
  "Ban tổ chức tự chịu toàn bộ trách nhiệm trước pháp luật, vận động viên và bên thứ ba về tính hợp pháp của giải, tính trung thực của hồ sơ và mọi hoạt động tổ chức.",
  "SprintHub không chịu bất kỳ trách nhiệm pháp lý nào phát sinh từ hồ sơ sai sự thật hoặc hành vi của Ban tổ chức. Ban tổ chức bồi hoàn cho SprintHub mọi thiệt hại, chi phí phát sinh từ vi phạm của mình.",
  "SprintHub có quyền ẩn hoặc hủy giải, khóa tài khoản và cung cấp thông tin cho cơ quan nhà nước khi phát hiện hoặc được yêu cầu xử lý vi phạm.",
] as const;

export const TERMS_OF_USE: DocSection[] = [
  { id: "pham-vi", title: "Phạm vi áp dụng", body: [
    "SprintHub cung cấp công cụ để ban tổ chức lập và điều hành giải chạy, để vận động viên đăng ký, theo dõi và xem kết quả.",
    "Mỗi giải do ban tổ chức của giải đó chịu trách nhiệm. Khi đăng ký, bạn đồng ý với cả điều lệ riêng của giải.",
  ] },
  { id: "tai-khoan", title: "Tài khoản", body: [
    "Bạn cung cấp thông tin đúng về mình và giữ kín mật khẩu. Mỗi người dùng tài khoản của chính mình.",
    "Nếu nghi có người khác dùng tài khoản, hãy đổi mật khẩu và đăng xuất khỏi mọi thiết bị trong mục Hồ sơ và tài khoản.",
  ] },
  { id: "le-phi", title: "Đăng ký và lệ phí", body: [
    "Lệ phí được chuyển thẳng cho ban tổ chức. SprintHub không thu hộ, không giữ tiền và không hoàn tiền thay ban tổ chức.",
    "Đơn chỉ có hiệu lực thi đấu sau khi ban tổ chức duyệt. Biên lai gửi lên phải là biên lai thật của chính giao dịch đó.",
  ] },
  { id: "ket-qua", title: "Thi đấu và kết quả", body: [
    "BIB và chip gắn với người đã đăng ký, không được đổi hay chuyển cho người khác.",
    "Kết quả do ban tổ chức chốt và công bố. Kết quả có thể được hiệu chỉnh sau khi xử lý khiếu nại, và bản mới sẽ ghi rõ số phiên bản.",
  ] },
  { id: "khong-duoc-phep", title: "Việc không được làm", body: [
    "Dùng thông tin hoặc biên lai của người khác, làm giả hồ sơ, can thiệp vào dữ liệu bấm giờ, hoặc truy cập phần không được phân quyền.",
  ] },
  { id: "ban-to-chuc", title: "Điều khoản dành cho Ban tổ chức", body: ORGANIZER_TERMS },
];

export const PRIVACY: DocSection[] = [
  { id: "du-lieu", title: "Dữ liệu được lưu", body: [
    "Tài khoản: họ tên, email, số điện thoại và những mục bạn tự điền thêm như ngày sinh, giới tính, quốc tịch, câu lạc bộ, người liên hệ khẩn cấp.",
    "Đăng ký giải: cự ly, cỡ áo, thông tin người giám hộ nếu có, ảnh biên lai chuyển khoản.",
    "Thi đấu: số BIB, mã chip, giờ qua các trạm, kết quả, khiếu nại và minh chứng bạn gửi.",
  ] },
  { id: "ai-xem", title: "Ai xem được", body: [
    "Ban tổ chức của giải bạn đăng ký và nhân sự được họ phân quyền xem thông tin cần cho công việc của giải đó.",
    "Trang công khai chỉ hiện tên, BIB và thành tích. Số điện thoại, email và ngày sinh không hiển thị công khai.",
  ] },
  { id: "ben-thu-ba", title: "Dịch vụ bên ngoài", body: [
    "Dữ liệu được lưu trên dịch vụ đám mây, và email được gửi qua một nhà cung cấp dịch vụ thư. Các bên này chỉ xử lý dữ liệu để vận hành SprintHub.",
    "Nếu bạn đăng nhập bằng Google, SprintHub nhận tên và email từ tài khoản Google đó.",
  ] },
  { id: "trinh-duyet", title: "Trên trình duyệt của bạn", body: [
    "SprintHub lưu một cookie ghi ngôn ngữ bạn chọn và giữ phiên đăng nhập trong bộ nhớ của trình duyệt. Đăng xuất sẽ xóa phiên này.",
    "Không có cookie quảng cáo hay công cụ theo dõi hành vi.",
  ] },
  { id: "bao-ve", title: "Bảo vệ tài khoản", body: [
    "Mật khẩu được lưu dưới dạng mã băm, không ai đọc lại được. Bạn có thể đăng xuất khỏi mọi thiết bị bất cứ lúc nào.",
  ] },
  { id: "quyen", title: "Quyền của bạn", body: [
    "Bạn xem và sửa thông tin cá nhân trong mục Hồ sơ và tài khoản.",
    "Với dữ liệu trong đơn đăng ký hoặc kết quả của một giải, hãy liên hệ ban tổ chức giải đó theo thông tin trên trang giải.",
  ] },
];
