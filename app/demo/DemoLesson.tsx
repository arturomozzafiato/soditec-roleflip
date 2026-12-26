'use client';

import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import styles from './demo.module.css';

const boardSteps = [
  { title: 'Sắp xếp dữ liệu', explanation: 'Sắp xếp tăng dần để thấy thứ tự các giá trị.' },
  { title: 'Tính trung bình', explanation: 'Cộng năm giá trị rồi chia cho 5. Tổng bằng 140, nên trung bình bằng 28.' },
  { title: 'Tìm điểm giữa', explanation: 'Với 5 giá trị, trung vị nằm ở vị trí thứ ba sau khi sắp xếp.' },
];

const answers = [
  { value: '28', label: '28, vì tổng chia cho số giá trị bằng 28.' },
  { value: '6', label: '6, vì đó là giá trị thứ ba trong dãy đã sắp xếp.' },
  { value: '4', label: '4, vì đó là giá trị thứ hai trong dãy.' },
];

export default function DemoLesson() {
  const [activeStep, setActiveStep] = useState(0);
  const [answer, setAnswer] = useState('');
  const [result, setResult] = useState<'correct' | 'retry' | null>(null);
  const boardButtons = useRef<HTMLButtonElement[]>([]);

  function checkAnswer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (answer) setResult(answer === '6' ? 'correct' : 'retry');
  }

  function revisitMiddle() {
    setActiveStep(2);
    boardButtons.current[2]?.focus();
  }

  return (
    <div className={styles.lesson}>
      <section className={styles.board} aria-labelledby="demo-board">
        <h2 id="demo-board">Bảng trắng</h2>
        <div className={styles.values} role="group" aria-label="Dãy đã sắp xếp: 2, 4, 6, 28, 100">
          {[2, 4, 6, 28, 100].map((value) => (
            <span key={value} data-middle={value === 6 && activeStep === 2 ? 'true' : undefined} aria-hidden="true">
              {value}
            </span>
          ))}
        </div>
        <p className={styles.note}>Chọn một bước để xem lại lời giải thích.</p>
        <div className={styles.steps} role="group" aria-label="Các bước trên bảng trắng">
          {boardSteps.map((step, index) => (
            <button
              key={step.title}
              ref={(element) => { if (element) boardButtons.current[index] = element; }}
              type="button"
              aria-pressed={index === activeStep}
              onClick={() => setActiveStep(index)}
            >
              {index + 1}. {step.title}
            </button>
          ))}
        </div>
        <p className={styles.explanation} aria-live="polite">{boardSteps[activeStep].explanation}</p>
      </section>

      <section className={styles.checkpoint} aria-labelledby="demo-checkpoint">
        <p className={styles.label}>Điểm dừng · Soi bẫy lập luận</p>
        <h2 id="demo-checkpoint">Fein nói: “Trung vị là 28”</h2>
        <form onSubmit={checkAnswer}>
          <fieldset>
            <legend>Bạn sẽ giải thích thế nào?</legend>
            {answers.map(({ value, label }) => (
              <label key={value} className={styles.option}>
                <input
                  type="radio"
                  name="demo-answer"
                  value={value}
                  checked={answer === value}
                  onChange={() => { setAnswer(value); setResult(null); }}
                />
                {label}
              </label>
            ))}
          </fieldset>
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={!answer}>Kiểm tra</button>
            <button type="button" className={styles.secondary} onClick={revisitMiddle}>Ôn lại điểm giữa</button>
          </div>
        </form>
        <div role="status">
          {result === 'retry' && (
            <p className={styles.retry}><strong>Thử lại.</strong> Hãy đếm vị trí từ trái sang phải để tìm số nằm giữa.</p>
          )}
          {result === 'correct' && (
            <p className={styles.correct}><strong>Đúng.</strong> Trung vị là 6. Số 28 là trung bình của dãy này.</p>
          )}
        </div>
      </section>
    </div>
  );
}
