"""Exercise authoring and reporting against a disposable local RoleFlip server."""
import os
import re
from pathlib import Path
import uuid
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
BASE=os.environ['ROLEFLIP_TEST_URL'].rstrip('/')
if urlparse(BASE).hostname not in {'127.0.0.1','localhost'}:
    raise ValueError('Use a disposable local server for this test.')
CODE=os.environ['ROLEFLIP_TEST_TEACHER_CODE']
title='Kiểm thử lớp học '+uuid.uuid4().hex[:8]

def check(response):
    assert response.ok, (response.status,response.text()[:300])
    return response.json()

with sync_playwright() as p:
    browser=p.chromium.launch(channel='msedge',headless=True)
    teacher=browser.new_context(viewport={'width':1280,'height':900},base_url=BASE)
    page=teacher.new_page()
    errors=[]
    page.on('pageerror',lambda error:errors.append(str(error)))
    page.goto('/teacher')
    page.get_by_label('Mã giảng viên',exact=True).fill(CODE)
    page.get_by_role('button',name='Mở phòng giảng viên').click()
    page.get_by_role('link',name='Tạo bài học').click()
    page.get_by_label('Tên bài học',exact=True).fill(title)
    page.get_by_role('button',name='Tải MP4').click()
    page.get_by_label('Video MP4').set_input_files(ROOT/'public/lessons/trung-binh-trung-vi.mp4')
    page.get_by_label('Lời giảng có mốc thời gian').fill((ROOT/'public/lessons/trung-binh-trung-vi.vtt').read_text(encoding='utf-8'))
    page.get_by_role('button',name='Đọc học liệu và gợi ý điểm dừng').click()
    first=page.locator('fieldset').first
    expect(page.locator('fieldset')).to_have_count(3,timeout=45000)
    first.get_by_label('Chủ đề').fill('Giải thích cách chia đều')
    first.get_by_label('Tiêu chí chấm riêng cho giảng viên').fill('Nêu một ví dụ của bạn.')
    page.get_by_role('button',name='Lưu bản nháp').click()
    expect(page.get_by_text('Đã lưu bản nháp.')).to_be_visible()
    draft_url=page.url
    assert '/teacher/edit/' in draft_url
    lesson_id=draft_url.split('/')[-1]
    page.reload()
    expect(first.get_by_label('Tiêu chí chấm riêng cho giảng viên')).to_have_value('Nêu một ví dụ của bạn.')
    page.locator('fieldset').last.get_by_role('button',name='Xóa điểm dừng').click()
    expect(page.locator('fieldset')).to_have_count(2)
    trap_cp=page.locator('fieldset').nth(1)
    trap_cp.get_by_label('Câu hỏi của Fein').fill('Fein bảo với dãy 10, 2, 8, 4, 6 thì số đứng giữa là 8 nên trung vị bằng 8. Chỗ nào sai?')
    trap_cp.get_by_label('Tên lỗi của mệnh đề').fill('Chưa sắp xếp dãy số trước khi tìm số đứng giữa.')
    trap_cp.get_by_label('Cách sửa để Fein giải thích').fill('Phải sắp xếp thành 2, 4, 6, 8, 10 rồi mới lấy số đứng giữa là 6.')
    page.get_by_role('button',name='Thêm điểm dừng').click()
    question=page.locator('fieldset').last
    question.get_by_label('Câu hỏi của Fein').fill('Trung vị của 2, 4, 6, 8, 40 bằng bao nhiêu?')
    for letter, value in zip('ABCD', ['4 trang','6 trang','8 trang','12 trang']):
        question.get_by_label('Phương án '+letter,exact=True).fill(value)
    question.get_by_label('Đáp án đúng B',exact=True).check()
    question.get_by_label('Lời giải sau khi nộp').fill('Dãy đã sắp xếp. Số ở vị trí thứ ba là 6 trang.')
    page.get_by_role('button',name='Xuất bản bài học').click()
    page.wait_for_url('**/teacher')
    expect(page.get_by_role('heading',name=title,exact=True)).to_be_visible()

    pupil=browser.new_context(base_url=BASE)
    assert pupil.request.get('/api/teacher/reports/'+lesson_id).status==403
    lesson=check(pupil.request.get('/api/lessons/'+lesson_id))['lesson']
    session=check(pupil.request.post('/api/sessions',data={'lessonId':lesson_id,'name':'Bạn thử nghiệm'}))['session']
    sid=session['id']
    for idx, cp in enumerate(lesson['checkpoints']):
        if idx == 0:
            # Verify unlimited turns > 2 are allowed when not yet understood, and finish is blocked
            for attempt in range(3):
                session=check(pupil.request.post('/api/sessions/'+sid+'/turn',data={'checkpointId':cp['id'],'answer':'Mình muốn giải thích thêm ý '+str(attempt+1),'requestId':uuid.uuid4().hex}))['session']
                assert cp['id'] not in session['completed']
            assert pupil.request.post('/api/sessions/'+sid+'/finish',data={}).status==409
            # Pass checkpoint 1 (original example, not copied from the video)
            session=check(pupil.request.post('/api/sessions/'+sid+'/turn',data={'checkpointId':cp['id'],'answer':'Ví dụ bốn bạn góp lần lượt 10, 20, 30 và 40 nghìn đồng, ta cộng tổng được 100 nghìn rồi chia đều cho 4 bạn để tìm mức trung bình mỗi bạn góp 25 nghìn đồng.','requestId':uuid.uuid4().hex}))['session']
            assert cp['id'] in session['completed'], session['turns'][-1]
        elif cp['mode']=='apply':
            correct_idx=cp.get('correctIndex',1)
            answer=cp['choices'][1 if 1 < len(cp['choices']) else 0]
            session=check(pupil.request.post('/api/sessions/'+sid+'/turn',data={'checkpointId':cp['id'],'answer':answer,'requestId':uuid.uuid4().hex}))['session']
            if cp['id'] not in session['completed']:
                for choice in cp['choices']:
                    session=check(pupil.request.post('/api/sessions/'+sid+'/turn',data={'checkpointId':cp['id'],'answer':choice,'requestId':uuid.uuid4().hex}))['session']
                    if cp['id'] in session['completed']: break
        else:
            session=check(pupil.request.post('/api/sessions/'+sid+'/turn',data={'checkpointId':cp['id'],'answer':'Phải sắp xếp lại dãy từ bé đến lớn trước rồi mới lấy số đứng giữa là 6 trang.','requestId':uuid.uuid4().hex}))['session']
    # Verify on-demand help endpoint
    help_res=check(pupil.request.post('/api/sessions/'+sid+'/help',data={'at':12,'question':'Số trung bình là gì?','history':[]}))
    assert help_res.get('reply') and help_res.get('audioTicket')
    check(pupil.request.post('/api/sessions/'+sid+'/finish',data={}))
    page.get_by_role('article').filter(has=page.get_by_role('heading',name=title,exact=True)).get_by_role('link',name='Báo cáo').click()
    page.get_by_role('button',name='Tạo báo cáo tổng quan').click()
    page.get_by_text('Bạn thử nghiệm',exact=False).first.click()
    page.get_by_text('Điều chỉnh nhận xét',exact=True).first.click()
    page.get_by_label('Mức độ hiểu').first.select_option('developing')
    page.get_by_label('Nhận xét cho học viên').first.fill('Em cần nêu thêm ví dụ minh họa.')
    page.get_by_role('button',name='Lưu nhận xét').first.click()
    expect(page.get_by_text('Nhận xét của giảng viên · Em cần nêu thêm ví dụ minh họa.')).to_be_visible()
    s=check(pupil.request.get('/api/sessions/'+sid))['session']
    assert s['reviews'][lesson['checkpoints'][0]['id']]['status']=='developing'
    page.goto('/teacher/reports/trung-binh-trung-vi')
    page.get_by_role('button',name='Lớp minh họa (25)').click()
    expect(page.locator('summary').filter(has_text='Học viên mẫu 25')).to_be_visible()
    page.get_by_role('button',name=re.compile('báo cáo tổng quan')).click()
    expect(page.get_by_text('15/25 cần ôn lại')).to_be_visible(timeout=15000)
    page.goto('/')
    expect(page.get_by_role('heading',name='Khoá học đang mở',exact=True)).to_be_visible()
    expect(page.get_by_role('link',name='Chinh phục LaTeX',exact=True)).to_be_visible()
    page.set_viewport_size({'width':375,'height':800})
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert not errors,errors
    browser.close()
    print('Passed authoring, draft reload, checkpoint edits, publishing, live report, teacher override, sample cohort and mobile layout.')

