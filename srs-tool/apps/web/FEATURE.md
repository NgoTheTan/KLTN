# Đặc tả Tính năng: Giao diện Người dùng Web SPA (`@srs-tool/web`)

## 1. Mục tiêu & Mã Yêu cầu Liên quan
- **Vai trò:** Ứng dụng Single-Page Application (React 18 + Vite) cung cấp không gian làm việc trực quan, hiện đại và phản hồi tức thì cho kỹ sư phân tích nghiệp vụ / sinh viên / kiến trúc sư phần mềm từ khâu tạo dự án, nạp tài liệu thô, theo dõi pipeline thời gian thực, trả lời câu hỏi làm rõ, rà soát truy vết 2 chiều tới thiết kế kiến trúc C4 và xuất hồ sơ SRS.
- **Ngăn xếp Công nghệ & Thiết kế Giao diện (Phase 2 — Cập nhật Light Mode 3 Bước):**
  - **Giao diện Sáng màu (`Light Mode`):** Tông nền `#f8fafc`, thẻ trắng `#ffffff`, viền `#e2e8f0`, chữ `#0f172a` tương phản cao, kết hợp trình soạn thảo `CodeMirror 6` nền sáng và bộ render SVG fallback Light Mode.
  - **Luồng làm việc 3 bước đơn giản hoá (`3-Step Guided Flow`):**
    1. **Bước 1 — Tải tài liệu (`ProjectDetailPage`):** Tải tệp / dán văn bản. **Worker nền chạy tự động** pipeline `S1 → S8` (chế độ mặc định ở hệ thống/worker, không bắt người dùng tự chọn chế độ hay giai đoạn chạy).
    2. **Bước 2 — Rà soát & Gợi ý từ mẫu (`RequirementsPage`):** Xem danh sách yêu cầu EARS đã chuẩn hoá, nhận **gợi ý bổ sung từ kho mẫu nền tảng (`YAML Profiles`)** để thêm nhanh chỉ với 1 nhấp chuột, và bấm **"Xác nhận yêu cầu & Sinh Thiết kế"**.
    3. **Bước 3 — Thiết kế Đa sơ đồ & Tech Stack qua Chatbot (`ArchitecturePage` / `DiagramEditorPage`):** Khám phá **7 loại sơ đồ** (`Context`, `Container`, `Component`, `Sequence`, `ER`, `Deployment`, `Dataflow`), bảng đề xuất Tech Stack có thể chuyển đổi phương án thay thế trực tiếp, và **Chatbot AI Kiến trúc** cho phép vẽ/chuyển loại sơ đồ hoặc chỉnh sửa thiết kế & công nghệ bằng hội thoại.
  - **Đa ngôn ngữ (`i18n`):** Context song ngữ `vi` / `en` chuyển đổi tức thì trên toàn bộ nhãn giao diện **mà không tải lại trang** (`NFR-USA-001`).
- **Mã yêu cầu đặc tả:**
  - `NFR-USA-001`: Giao diện hỗ trợ đầy đủ tiếng Việt và tiếng Anh, chuyển đổi tức thì không reload.
  - `NFR-USA-005`: Mọi thông báo lỗi đều giải thích nguyên nhân và hướng dẫn hành động tiếp theo (VD: tệp PDF scan, hết quota ngày → gợi ý bấm chạy chế độ `Tiết kiệm / Eco`).
  - `NFR-USA-006`: Gắn huy hiệu nguồn gốc (`Origin Badge`) phân biệt rõ bằng màu sắc & biểu tượng cho mọi yêu cầu: **Nêu rõ (`Explicit`)**, **Hệ thống suy ra (`Inferred` — cần bấm xác nhận)**, và **Giả định (`Assumption`)**, cùng huy hiệu bậc xử lý (`Rule` / `Local ML` / `LLM`).
  - `FR-RVW-001..003`, `FR-RVW-007`, `FR-DIA-004..007`, `FR-AGT-003`, `FR-ACC-005`.

---

## 2. Cấu trúc Thư mục Đích (`srs-tool/apps/web/src`)
```text
apps/web/src/
├── api/
│   └── client.ts              # Typed HTTP + SSE client gắn Bearer JWT & xử lý lỗi chuẩn hoá
├── i18n/
│   ├── locales/vi.ts          # Từ điển tiếng Việt đầy đủ
│   ├── locales/en.ts          # Từ điển tiếng Anh đầy đủ
│   └── I18nProvider.tsx       # Hook useI18n() đổi ngôn ngữ tức thì + đồng bộ PATCH /auth/me
├── auth/
│   └── AuthProvider.tsx       # Quản lý phiên JWT, hồ sơ người dùng & đăng nhập nhanh/OAuth
├── components/
│   ├── AppShell.tsx           # Thanh điều hướng đỉnh, chuyển đổi VI/EN, đồng hồ Quota Token ngày
│   ├── CoverageBar.tsx        # Thanh tiến độ Sổ phủ 4 màu (Mapped / Not-Req / Unresolved / Unmapped)
│   ├── RunProgressDrawer.tsx  # Theo dõi tiến độ 8 giai đoạn S1→S8 thời gian thực qua EventSource (SSE)
│   ├── ClarificationInbox.tsx # Hộp thư câu hỏi làm rõ S5 gom theo chủ đề + chọn gợi ý / bỏ qua
│   ├── OriginBadge.tsx        # Huy hiệu phân biệt Explicit / Inferred / Assumption & Tier 0/1/2
│   ├── VersionDiffModal.tsx   # Xem lịch sử phiên bản yêu cầu, so sánh diff & bấm Revert
│   ├── CodeMirrorPuml.tsx     # Trình sửa PlantUML trên nền CodeMirror 6 có đánh dấu dòng lỗi
│   └── AgentPatchSidebar.tsx  # Khung chat AI Agent + xem trước ảnh SVG nháp + nút Accept / Reject
└── pages/
    ├── ProjectsPage.tsx       # Màn hình 1: Danh sách dự án, Tạo dự án mới (chọn Web/Mobile/IoT), Quota
    ├── ProjectDetailPage.tsx  # Màn hình 2: Nạp tài liệu (kéo thả + dán text/email), Checklist, Sổ phủ, Chạy S1→S8 & Xuất gói ZIP
    ├── RequirementsPage.tsx   # Màn hình 3: Bàn làm việc rà soát EARS/INCOSE song song đoạn nguồn + Hộp thư S5 + Glossary
    ├── ArchitecturePage.tsx   # Màn hình 4: Khám phá Kiến trúc tổng hợp, Bảng điểm Tech Stack & Thanh lệnh nhanh 0-token
    └── DiagramEditorPage.tsx  # Màn hình 5: Studio sơ đồ C4 hai chế độ (Model / Detached) + AI Agent Sidebar
```

---

## 3. Đặc tả Chi tiết 5 Màn hình Nghiệp vụ & Hợp đồng API

### 3.1. `api/client.ts` (Hợp đồng Kết nối Backend)
- Tự động đọc và đính kèm `Authorization: Bearer <token>` từ `localStorage` cho mọi request tới `/api/v1` (và truyền `?token=` hoặc header tương thích khi mở SSE nếu cần).
- Bổ sung đầy đủ các nhóm phương thức có kiểu dữ liệu chặt từ `@srs-tool/schemas`:
  - `auth`: `devLogin`, `login`, `me`, `updateLocale`
  - `usage`: `getCurrent`, `getLedger`
  - `projects`: `list`, `get`, `create`, `update`, `delete`, `getCoverage`, `getChecklist`, `updateChecklistItem`, `lockBaseline`, `startRun`, `getRun`, `getRunDecisions`, `escalateRun`, `cancelRun`, `subscribeRunEvents`
  - `documents`: `uploadFile` *(đọc `File` bằng `FileReader` sang Base64 gửi JSON chuẩn `{ contentBase64, filename, mimeType, kind }` khớp `IngestionController`)*, `ingestText`, `list`, `delete`
  - `requirements`: `list`, `get`, `create`, `update`, `revert`, `diff`, `listQuestions`, `answerQuestion`, `listGlossary`, `addGlossaryTerm`
  - `architecture`: `getByProject`, `synthesize`, `applyPatch`, `executeCommand`
  - `diagrams`: `listByModel`, `getJson`, `updatePuml`, `resetToModel`
  - `agent`: `createSession`, `getSession`, `sendMessage`, `acceptPatch`, `rejectPatch`
  - `exports`: `create`, `listByProject`, `get`

### 3.2. Đặc tả Chức năng Từng Trang (Luồng 3 Bước Light Mode)
1. **`ProjectsPage` (`/`):**
   - Thẻ tổng quan hạn ngạch token trong ngày và danh sách dự án giao diện sáng màu.
   - Modal tạo dự án mới (Web/Mobile/IoT, ngôn ngữ `VI/EN/Bilingual`, ràng buộc kỹ thuật) và nút **"Tạo Dự án mẫu Song ngữ"** điều hướng thẳng vào Bước 1.
2. **`ProjectDetailPage` (`/projects/:id` — Bước 1: Tải tài liệu & Worker tự động):**
   - Khu vực nạp liệu 2 tab: **Tải tệp lên** (`.pdf`, `.docx`, `.md`, `.txt`, `.eml`) và **Dán văn bản / Chuỗi Email**.
   - Ngay sau khi tải tài liệu, hệ thống tự động đưa job vào **Worker nền (`S1 → S8`)** và hiển thị thanh tiến độ `RunProgressDrawer` theo thời gian thực qua SSE + nút chuyển sang Bước 2 (không hiển thị các tuỳ chọn chế độ chạy hay giai đoạn bắt đầu cho người dùng).
   - Hiển thị thanh tiến độ **Sổ phủ (`Coverage Ledger`)** và danh sách tài liệu đã nạp.
3. **`RequirementsPage` (`/projects/:id/requirements` — Bước 2: Rà soát, Gợi ý Mẫu & Xác nhận):**
   - Bố cục 3 cột rõ ràng: Danh sách yêu cầu EARS bên trái, Khung đối chiếu chi tiết + đoạn nguồn trích dẫn + sửa/duyệt ở giữa, và **Cột Gợi ý từ Mẫu nền tảng** bên phải (sinh từ `checklist` với `suggested_statement`, nút `Thêm vào yêu cầu` 1-click và `Mark N/A`).
   - Nút hành động chính **"Xác nhận yêu cầu & Sinh Thiết kế"** (`POST /projects/:id/confirm-requirements`) chốt mốc Baseline, tự động tổng hợp `ArchitectureModel` + Tech Stack và chuyển sang Bước 3.
4. **`ArchitecturePage` (`/projects/:id/architecture` — Bước 3: Studio Đa sơ đồ & Tech Stack qua Chatbot):**
   - Cho phép chuyển đổi mượt mà giữa **7 góc nhìn sơ đồ** (`Context`, `Container`, `Component`, `Sequence`, `ER`, `Deployment`, `Dataflow`), bảng **Đề xuất Công nghệ (`Tech Stack`)** có thể bấm chọn trực tiếp các phương án thay thế (`alternatives`), trình sửa mã `CodeMirror 6` bật/tắt tuỳ chọn, nút xuất hồ sơ `.zip`, và **Chatbot Trợ lý Kiến trúc** ở cột phải để ra lệnh vẽ/chuyển loại sơ đồ, thêm thành phần hoặc đổi Tech Stack trực tiếp qua hội thoại.
5. **`DiagramEditorPage` (`/projects/:id/diagrams/:diagramId`):**
   - Chế độ toàn màn hình để chỉnh sửa chuyên sâu từng mã `.puml` trên `CodeMirror 6` (`model` vs `detached`), hỗ trợ toàn bộ 7 loại sơ đồ và tích hợp cùng AI Chatbot Sidebar.

---

## 4. Trạng thái Triển khai
- **Hoàn thành (Phase 2 cập nhật Light Mode + Luồng 3 Bước + Chatbot Studio):** Đã cài đặt đầy đủ `AppShell` (stepper 3 bước sáng màu), `client.ts` (kèm `applyChecklistTemplate`, `confirmRequirements`, `diagrams.getByView`, `agent.sendMessage` hỗ trợ chuyển góc nhìn & `auto_apply`), `I18nProvider` (`VI/EN`), các component Light Mode (`CodeMirrorPuml`, `RunProgressDrawer`, `AgentPatchSidebar`, `CoverageBar`, `ClarificationInbox`, `OriginBadge`, `VersionDiffModal`) và cả 5 trang React.

---

## 5. Tiêu chí Nghiệm thu & Kịch bản Kiểm thử
- [ ] Bấm nút chuyển ngôn ngữ `VI ↔ EN` trên thanh Header đổi tức thì 100% nhãn menu, nút bấm, bộ lọc và thông báo mà không reload trang hay làm mất dữ liệu form đang nhập (`NFR-USA-001`).
- [ ] Mọi yêu cầu hiển thị trên `RequirementsPage` đều có huy hiệu phân biệt rõ `Explicit` / `Inferred` / `Assumption` (`NFR-USA-006`) và bấm vào đoạn nguồn mở đúng vị trí trích dẫn.
- [ ] Trên `DiagramEditorPage`, khi gõ sửa mã `.puml` trong CodeMirror 6 và lưu: chế độ chuyển sang `Detached` có banner cảnh báo rõ ràng; nếu gõ sai cú pháp PlantUML, dòng lỗi được báo rõ và khung bên phải vẫn giữ nguyên bức ảnh SVG hợp lệ liền trước (`FR-DIA-004`, `FR-DIA-006`).
- [ ] `pnpm --dir srs-tool --filter @srs-tool/web build` và `typecheck` hoàn tất 0 lỗi.
