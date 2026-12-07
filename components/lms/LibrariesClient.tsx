'use client';

import { useState } from 'react';
import { Database, FileUp, FolderPlus, Plus, Shuffle, Tag, Trash2 } from 'lucide-react';
import type { LibraryQuestion, QuestionLibrary } from '@/lib/lms-types';

const SAMPLE_MOODLE_XML = `<quiz>
  <question type="multichoice">
    <name><text>Câu hỏi xuống dòng trong LaTeX</text></name>
    <questiontext format="html"><text>Lệnh nào dùng để ngắt dòng thủ công trong đoạn văn LaTeX?</text></questiontext>
    <answer fraction="100"><text>\\\\</text></answer>
    <answer fraction="0"><text>&lt;br&gt;</text></answer>
    <answer fraction="0"><text>\\newlineparagraph</text></answer>
  </question>
</quiz>`;

export default function LibrariesClient({ initial }: { initial: QuestionLibrary[] }) {
  const [libraries, setLibraries] = useState(initial);
  const [selectedId, setSelectedId] = useState(initial[0]?.id || '');
  const [tagFilter, setTagFilter] = useState('all');
  const [msg, setMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Create New Library
  const [showNewLib, setShowNewLib] = useState(false);
  const [newLibName, setNewLibName] = useState('');
  const [newLibDesc, setNewLibDesc] = useState('');

  // New Question
  const [qTitle, setQTitle] = useState('');
  const [qPrompt, setQPrompt] = useState('');
  const [qTags, setQTags] = useState('preamble, co-ban');

  // Tag Management
  const [opTag, setOpTag] = useState('');
  const [nextTag, setNextTag] = useState('');

  // Randomization Preview
  const [sampleSize, setSampleSize] = useState(2);
  const [sampledQuestions, setSampledQuestions] = useState<LibraryQuestion[]>([]);

  // Moodle XML
  const [moodleXml, setMoodleXml] = useState('');
  const [importMode, setImportMode] = useState<'expand' | 'replace'>('expand');

  const lib = libraries.find((l) => l.id === selectedId) || libraries[0];
  const allTags = Array.from(new Set(lib?.questions.flatMap((q) => q.tags) || []));
  const visibleQuestions = (lib?.questions || []).filter(
    (q) => tagFilter === 'all' || q.tags.includes(tagFilter),
  );

  async function createLibrary(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    setMsg('');
    if (!newLibName.trim()) {
      setErrorMsg('Vui lòng nhập tên ngân hàng câu hỏi mới.');
      return;
    }
    const res = await fetch('/api/lms/libraries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create_library',
        name: newLibName.trim(),
        description: newLibDesc.trim(),
        org: 'SoDiTEC',
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.error || 'Không thể tạo ngân hàng câu hỏi mới.');
      return;
    }
    if (data.library) {
      setLibraries((prev) => [...prev, data.library]);
      setSelectedId(data.library.id);
      setNewLibName('');
      setNewLibDesc('');
      setShowNewLib(false);
      setSampledQuestions([]);
      setMsg(`Đã khởi tạo ngân hàng câu hỏi "${data.library.name}".`);
    }
  }

  async function addQuestion(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    setMsg('');
    if (!lib) return;
    if (!qTitle.trim() || !qPrompt.trim()) {
      setErrorMsg('Vui lòng nhập đầy đủ tiêu đề câu hỏi và nội dung đề bài trước khi thêm.');
      return;
    }
    const res = await fetch('/api/lms/libraries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'add_question',
        libraryId: lib.id,
        title: qTitle.trim(),
        prompt: qPrompt.trim(),
        tags: qTags,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.error || 'Không thể thêm câu hỏi.');
      return;
    }
    if (data.library) {
      setLibraries((prev) => prev.map((l) => (l.id === lib.id ? data.library : l)));
      setQTitle('');
      setQPrompt('');
      setMsg('Đã thêm câu hỏi mới vào ngân hàng.');
    }
  }

  async function deleteQuestion(questionId: string, title: string) {
    setErrorMsg('');
    setMsg('');
    if (!lib) return;
    const res = await fetch('/api/lms/libraries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'delete_question',
        libraryId: lib.id,
        questionId,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.error || 'Không thể xoá câu hỏi.');
      return;
    }
    if (data.library) {
      setLibraries((prev) => prev.map((l) => (l.id === lib.id ? data.library : l)));
      setSampledQuestions((prev) => prev.filter((q) => q.id !== questionId));
      setMsg(`Đã xoá câu hỏi "${title}" khỏi ngân hàng.`);
    }
  }

  async function runTagOp(op: 'clone' | 'rename' | 'delete') {
    setErrorMsg('');
    setMsg('');
    if (!lib) return;
    if (!opTag) {
      setErrorMsg('Vui lòng chọn một nhãn (Tag) trong danh sách trước khi thực hiện thao tác.');
      return;
    }
    if ((op === 'clone' || op === 'rename') && !nextTag.trim()) {
      setErrorMsg('Vui lòng nhập tên nhãn (Tag) mới để sao chép hoặc đổi tên.');
      return;
    }
    const res = await fetch('/api/lms/libraries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'manage_tag', libraryId: lib.id, op, tag: opTag, nextTag: nextTag.trim() }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.error || 'Không thể thực hiện thao tác trên nhãn.');
      return;
    }
    if (data.library) {
      setLibraries((prev) => prev.map((l) => (l.id === lib.id ? data.library : l)));
      if (op === 'delete' || op === 'rename') {
        setOpTag('');
        if (tagFilter === opTag) setTagFilter('all');
      }
      setNextTag('');
      const opLabel =
        op === 'clone' ? 'sao chép nhãn' : op === 'rename' ? 'đổi tên / gộp nhãn' : 'xoá nhãn';
      setMsg(`Đã ${opLabel} cho "${opTag}" thành công.`);
    }
  }

  function drawRandomSample() {
    setErrorMsg('');
    setMsg('');
    if (!visibleQuestions.length) {
      setErrorMsg('Không có câu hỏi nào trong bộ lọc hiện tại để rút đề ngẫu nhiên.');
      return;
    }
    const pool = [...visibleQuestions];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const count = Math.max(1, Math.min(pool.length, sampleSize));
    setSampledQuestions(pool.slice(0, count));
    setMsg(`Đã rút ngẫu nhiên ${count}/${visibleQuestions.length} câu hỏi kiểm tra thử.`);
  }

  async function importMoodle() {
    setErrorMsg('');
    setMsg('');
    if (!lib) return;
    if (!moodleXml.trim()) {
      setErrorMsg(
        'Vui lòng dán nội dung Moodle XML (hoặc nhấn "Chèn mẫu XML minh hoạ") trước khi chuyển đổi.',
      );
      return;
    }
    const res = await fetch('/api/lms/libraries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'import_moodle_xml',
        libraryId: lib.id,
        xml: moodleXml,
        mode: importMode,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setErrorMsg(data.error || 'Không thể nhập dữ liệu Moodle XML.');
      return;
    }
    if (data.library) {
      setLibraries((prev) => prev.map((l) => (l.id === lib.id ? data.library : l)));
      setMsg(
        `Đã nhập thành công ${data.importedCount} câu hỏi từ Moodle XML (bỏ qua ${data.skippedCount} mục không tương thích).`,
      );
    }
  }

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div className="panel" style={{ display: 'grid', gap: 12, minWidth: 0 }}>
        <div className="split" style={{ flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', minWidth: 0, flex: '1 1 260px' }}>
            <Database size={20} color="#1267d6" />
            <select
              aria-label="Chọn ngân hàng câu hỏi"
              value={selectedId}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setTagFilter('all');
                setSampledQuestions([]);
              }}
              className="text-input"
              style={{ fontWeight: 700, flex: '1 1 240px', width: 'auto' }}
            >
              {libraries.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.questions.length} câu hỏi)
                </option>
              ))}
            </select>
          </div>
          <div className="actions">
            <select
              aria-label="Lọc câu hỏi theo nhãn"
              value={tagFilter}
              onChange={(e) => {
                setTagFilter(e.target.value);
                setSampledQuestions([]);
              }}
              className="text-input"
              style={{ width: 'auto', minWidth: 180 }}
            >
              <option value="all">Nhãn chủ đề: Tất cả</option>
              {allTags.map((t) => (
                <option key={t} value={t}>
                  #{t}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn small"
              onClick={() => setShowNewLib((v) => !v)}
            >
              <FolderPlus size={14} /> {showNewLib ? 'Đóng khung tạo mới' : '+ Tạo ngân hàng mới'}
            </button>
          </div>
        </div>

        {showNewLib && (
          <form
            onSubmit={createLibrary}
            noValidate
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              paddingTop: 12,
              borderTop: '1px solid #e2e8f0',
              alignItems: 'center',
            }}
          >
            <input
              aria-label="Tên ngân hàng câu hỏi mới"
              className="text-input"
              style={{ flex: '1 1 220px', width: 'auto' }}
              value={newLibName}
              onChange={(e) => setNewLibName(e.target.value)}
              placeholder="Tên ngân hàng mới (VD: Ngân hàng Giải thuật & Đệ quy)..."
            />
            <input
              aria-label="Mô tả ngắn ngân hàng câu hỏi"
              className="text-input"
              style={{ flex: '1 1 220px', width: 'auto' }}
              value={newLibDesc}
              onChange={(e) => setNewLibDesc(e.target.value)}
              placeholder="Mô tả mục đích sử dụng (tuỳ chọn)..."
            />
            <button type="submit" className="btn primary small">
              Khởi tạo ngân hàng
            </button>
          </form>
        )}
      </div>

      {errorMsg && (
        <p className="error" role="alert">
          {errorMsg}
        </p>
      )}
      {msg && <p className="notice">{msg}</p>}

      {!lib ? (
        <div className="panel" style={{ padding: '32px 24px', textAlign: 'center', color: '#475569' }}>
          Chưa có ngân hàng câu hỏi nào.
        </div>
      ) : (
      <div className="two-col">
        <div className="panel fields" style={{ minWidth: 0 }}>
          <div className="split" style={{ flexWrap: 'wrap' }}>
            <h2>Danh sách câu hỏi ({visibleQuestions.length})</h2>
            <div className="actions">
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.82rem' }}>
                Số câu rút:
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, visibleQuestions.length)}
                  value={sampleSize}
                  onChange={(e) => setSampleSize(Math.max(1, Number(e.target.value) || 1))}
                  className="text-input"
                  style={{ width: 64, padding: '4px 8px' }}
                />
              </label>
              <button type="button" className="btn small" onClick={drawRandomSample}>
                <Shuffle size={13} /> Rút thử đề ngẫu nhiên
              </button>
            </div>
          </div>

          {sampledQuestions.length > 0 && (
            <div
              style={{
                background: '#f1f6fd',
                border: '1px solid rgba(18,103,214,0.22)',
                borderRadius: 12,
                padding: 14,
                display: 'grid',
                gap: 8,
              }}
            >
              <div className="split" style={{ flexWrap: 'wrap' }}>
                <strong style={{ color: '#0b3b66', fontSize: '0.88rem' }}>
                  Bản xem trước đề rút ngẫu nhiên ({sampledQuestions.length} câu)
                </strong>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setSampledQuestions([])}
                >
                  Ẩn bản xem trước
                </button>
              </div>
              {sampledQuestions.map((sq, idx) => (
                <div key={sq.id} style={{ fontSize: '0.84rem', color: '#0c2340' }}>
                  <b>Câu {idx + 1}:</b> {sq.title} —{' '}
                  <span className="fine">{sq.problem?.promptHtml}</span>
                </div>
              ))}
            </div>
          )}

          {visibleQuestions.length === 0 ? (
            <p className="fine">
              Chưa có câu hỏi nào trong ngân hàng này (hoặc theo nhãn đang lọc). Hãy thêm câu hỏi mới bên dưới hoặc nhập từ Moodle XML.
            </p>
          ) : (
            visibleQuestions.map((q) => (
              <div
                key={q.id}
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: 12,
                  padding: 14,
                  minWidth: 0,
                }}
              >
                <div className="split" style={{ flexWrap: 'wrap' }}>
                  <strong style={{ overflowWrap: 'anywhere' }}>{q.title}</strong>
                  <div className="actions">
                    {q.tags.map((t) => (
                      <span key={t} className="badge">
                        #{t}
                      </span>
                    ))}
                    <button
                      type="button"
                      className="btn small danger"
                      aria-label={`Xoá câu hỏi ${q.title}`}
                      onClick={() => void deleteQuestion(q.id, q.title)}
                    >
                      <Trash2 size={13} /> Xoá
                    </button>
                  </div>
                </div>
                {q.problem && (
                  <p style={{ fontSize: '0.86rem', color: '#475569', marginTop: 6, overflowWrap: 'anywhere' }}>
                    {q.problem.promptHtml}
                  </p>
                )}
              </div>
            ))
          )}

          <form
            onSubmit={addQuestion}
            noValidate
            className="fields"
            style={{ borderTop: '1px solid #e2e8f0', paddingTop: 14 }}
          >
            <h3>Thêm câu hỏi mới vào ngân hàng</h3>
            <input
              aria-label="Tiêu đề câu hỏi"
              className="text-input"
              value={qTitle}
              onChange={(e) => setQTitle(e.target.value)}
              placeholder="Tiêu đề câu hỏi..."
            />
            <input
              aria-label="Nội dung đề bài"
              className="text-input"
              value={qPrompt}
              onChange={(e) => setQPrompt(e.target.value)}
              placeholder="Nội dung đề bài..."
            />
            <input
              aria-label="Nhãn phân loại câu hỏi"
              className="text-input"
              value={qTags}
              onChange={(e) => setQTags(e.target.value)}
              placeholder="Nhãn phân loại (cách nhau bởi dấu phẩy, VD: de-quy, co-ban)"
            />
            <button type="submit" className="btn primary" style={{ width: 'fit-content' }}>
              <Plus size={15} /> Thêm vào ngân hàng
            </button>
          </form>
        </div>

        <aside style={{ display: 'grid', gap: 16, minWidth: 0 }}>
          <div className="panel fields" style={{ minWidth: 0 }}>
            <h3>
              <Tag size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Quản lý nhãn chủ đề (Tag)
            </h3>
            <select
              aria-label="Chọn nhãn cần thao tác"
              className="text-input"
              value={opTag}
              onChange={(e) => setOpTag(e.target.value)}
            >
              <option value="">-- Chọn nhãn hiện có --</option>
              {allTags.map((t) => (
                <option key={t} value={t}>
                  #{t}
                </option>
              ))}
            </select>
            <input
              aria-label="Tên nhãn mới"
              className="text-input"
              value={nextTag}
              onChange={(e) => setNextTag(e.target.value)}
              placeholder="Tên nhãn mới (dùng khi sao chép / đổi tên)..."
            />
            <div className="actions">
              <button type="button" className="btn small" onClick={() => void runTagOp('clone')}>
                Sao chép nhãn
              </button>
              <button type="button" className="btn small" onClick={() => void runTagOp('rename')}>
                Đổi tên / Gộp
              </button>
              <button type="button" className="btn small danger" onClick={() => void runTagOp('delete')}>
                Xoá nhãn
              </button>
            </div>
          </div>

          <div className="panel fields" style={{ minWidth: 0 }}>
            <div className="split" style={{ flexWrap: 'wrap' }}>
              <h3>
                <FileUp size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} /> Nhập từ Moodle XML
              </h3>
              <button
                type="button"
                className="btn small"
                onClick={() => setMoodleXml(SAMPLE_MOODLE_XML)}
              >
                Chèn mẫu XML minh hoạ
              </button>
            </div>
            <select
              aria-label="Chế độ nhập Moodle XML"
              className="text-input"
              value={importMode}
              onChange={(e) => setImportMode(e.target.value as 'expand' | 'replace')}
            >
              <option value="expand">Nối thêm vào ngân hàng hiện tại</option>
              <option value="replace">Thay thế toàn bộ câu hỏi hiện tại</option>
            </select>
            <textarea
              rows={6}
              aria-label="Nội dung Moodle XML"
              className="text-input"
              value={moodleXml}
              onChange={(e) => setMoodleXml(e.target.value)}
              placeholder={'Dán nội dung tệp <quiz>...</quiz> xuất từ Moodle vào đây...'}
              style={{ fontFamily: 'JetBrains Mono, monospace', fontSize: '0.75rem' }}
            />
            <button
              type="button"
              className="btn primary"
              style={{ width: '100%', whiteSpace: 'normal', textAlign: 'center' }}
              onClick={() => void importMoodle()}
            >
              Chuyển đổi &amp; Nhập câu hỏi
            </button>
          </div>
        </aside>
      </div>
      )}
    </div>
  );
}
