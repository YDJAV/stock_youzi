/* ============================================================
   游资动向 · 连板天梯（同花顺官方 limit-up-ladder）
   数据：近 30 个交易日的连板梯队矩阵 + 涨停市场统计
   视图：今日梯队（分层色块） / 30日天梯（矩阵）
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    var LS = 'yz_ladder2_';
    var LEVELS = [
        { key: 'seven_over', n: 7, label: '7板+' },
        { key: 'six_board', n: 6, label: '6板' },
        { key: 'five_board', n: 5, label: '5板' },
        { key: 'four_board', n: 4, label: '4板' },
        { key: 'three_board', n: 3, label: '3板' },
        { key: 'two_board', n: 2, label: '2板' }
    ];

    var state = {
        dates: [], days: {}, stat: null, quotes: {}, qDate: '',
        date: '', view: 'today', loading: false, error: '', at: ''
    };

    function el(tag, cls, html) {
        var d = document.createElement(tag);
        if (cls) d.className = cls;
        if (html != null) d.innerHTML = html;
        return d;
    }
    function lvClass(n) { return 'lv' + (n >= 7 ? 7 : n); }
    function alertTag(s) {
        var P = window.__YZ_PULSE__;
        if (!P || !P.alertBadge) return '';
        var html = P.alertBadge(s.ticker);
        return html ? '<span class="lad2-alert">' + html + '</span>' : '';
    }

    function load(force) {
        var THS = window.__YZ_THS__;
        if (!THS || !THS.has()) {
            state.loading = false;
            state.error = '连板天梯走同花顺官方数据，需要先在「我的 → 数据源」里填 Key';
            return Promise.reject(new Error(state.error));
        }
        var ck = LS + T.todayKey();
        if (!force) {
            var c = T.readJSON(ck, null);
            if (c && c.dates && c.dates.length) {
                state.dates = c.dates; state.days = c.days; state.stat = c.stat;
                state.at = c.at || ''; state.error = '';
                state.loading = false;          /* 命中缓存也必须复位，否则一直显示「加载中…」 */
                return Promise.resolve();
            }
        }
        state.loading = true; state.error = '';
        return Promise.all([
            THS.get('/api/a-share/special-data/limit-up-ladder', 20000),
            THS.get('/api/a-share/special-data/limit-up-statistics', 15000).catch(function () { return null; })
        ]).then(function (r) {
            var d = r[0] || {};
            var dates = (d.window && d.window.date_list) || [];
            var days = {};
            (d.item || []).forEach(function (x) { days[x.date] = x.boards || {}; });
            if (!dates.length) throw new Error('官方天梯接口返回空');
            state.dates = dates; state.days = days; state.stat = r[1] || null;
            state.loading = false;
            state.at = T.pad(new Date().getHours()) + ':' + T.pad(new Date().getMinutes());
            T.writeJSON(ck, { dates: dates, days: days, stat: state.stat, at: state.at });
        }).catch(function (e) {
            state.loading = false;
            state.error = '连板天梯加载失败：' + (e && e.message ? e.message : '网络异常');
            throw e;
        });
    }

    function pickDate() {
        var want = T.currentDate();
        if (state.dates.indexOf(want) >= 0) return want;
        return state.dates[0] || want;
    }
    function listOf(date, key) {
        var b = state.days[date];
        return (b && b[key]) || [];
    }
    function maxBoard(date) {
        var m = 0;
        LEVELS.forEach(function (L) {
            listOf(date, L.key).forEach(function (s) { m = Math.max(m, Number(s.board_num) || L.n); });
        });
        return m;
    }
    function countBoards(date) {
        var n = 0;
        LEVELS.forEach(function (L) { n += listOf(date, L.key).length; });
        return n;
    }
    function promoOf(n) {
        var s = state.stat;
        if (!s || !s.page_boards) return null;
        var want = n >= 5 ? 'five_plus' : ({ 2: 'two', 3: 'three', 4: 'four' })[n];
        var hit = null;
        s.page_boards.forEach(function (b) { if (b.board_level === want) hit = b; });
        if (!hit || hit.promotion_rate == null) return null;
        return Math.round(Number(hit.promotion_rate) * 100);
    }
    function firstBoardCount() {
        var s = state.stat;
        if (!s || !s.page_boards) return null;
        var hit = null;
        s.page_boards.forEach(function (b) { if (b.board_level === 'one') hit = b; });
        return hit ? hit.stock_count : null;
    }

    function ensureQuotes(date, root) {
        if (date !== state.dates[0]) return;           /* 历史日不显示实时涨幅，避免误导 */
        if (state.qDate === date) return;
        var codes = [];
        LEVELS.forEach(function (L) {
            listOf(date, L.key).forEach(function (s) { codes.push(s.ticker); });
        });
        if (!codes.length) { state.qDate = date; return; }
        state.qDate = date;
        window.__YZ_THS__.snapshots(codes).then(function (q) {
            state.quotes = q || {};
            render(root);
        });
    }

    function openK(s) { if (window.__showKline) window.__showKline(s.ticker, s.name); }
    function addPool(s, ev) {
        if (ev) ev.stopPropagation();
        if (window.__YZ_POOL__ && window.__YZ_POOL__.add) {
            var ok = window.__YZ_POOL__.add(s.ticker, s.name);
            T.toast(ok ? ('已加入股票池：' + s.name) : (s.name + ' 已在池中'), ok ? 'ok' : '');
        } else T.toast('股票池模块未加载', 'err');
    }

    /* ---------- 顶部：统计 + 30日高度趋势 ---------- */
    function renderTop(root, date) {
        var st = state.stat, isLatest = (date === state.dates[0]);
        var sum = el('div', 'lad-sum');
        var cells = [
            ['涨停', (st && isLatest) ? st.limit_up_stock_count : '—'],
            ['连板', countBoards(date)],
            ['最高', (maxBoard(date) || 0) + '板'],
            ['炸板', (st && isLatest) ? st.open_stock_count : '—'],
            ['封板率', (st && isLatest && st.seal_rate != null) ? Math.round(st.seal_rate * 100) + '%' : '—']
        ];
        cells.forEach(function (c) {
            var d = el('div', 'lad-cell');
            d.innerHTML = '<b>' + c[1] + '</b><span>' + c[0] + '</span>';
            sum.appendChild(d);
        });
        root.appendChild(sum);

        /* 情绪温度摘要：点一下直达情绪页 */
        var P = window.__YZ_PULSE__;
        var tp = P && P.temperature && P.temperature();
        if (tp && tp.level && date === state.dates[0]) {
            var strip = el('div', 'pls-lad-temp');
            strip.innerHTML = '<b class="' + tp.level.cls + '">情绪：' + tp.level.name + ' ' + tp.score + '分</b>' +
                '<span>' + tp.level.pos + ' · 封板率 ' + (tp.seal != null ? Math.round(tp.seal * 100) + '%' : '—') +
                ' · 2进3 ' + (tp.secondPromo != null ? Math.round(tp.secondPromo * 100) + '%' : '—') + '</span><i>详情 ›</i>';
            strip.onclick = function () {
                var b = document.querySelector('.tp-seg-btn[data-mode="pulse"]');
                if (b) b.click();
            };
            root.appendChild(strip);
        }

        /* 高度趋势：一眼看退潮还是回暖 */
        var chrono = state.dates.slice().reverse();
        var peak = chrono.reduce(function (m, d) { return Math.max(m, maxBoard(d)); }, 1);
        var tr = el('div', 'lad2-trend');
        tr.appendChild(el('div', 'lad2-trend-t', '近' + chrono.length + '日最高板 · 点柱子切换日期'));
        var bars = el('div', 'lad2-bars');
        chrono.forEach(function (d) {
            var m = maxBoard(d);
            var col = el('div', 'lad2-barcol' + (d === date ? ' on' : ''));
            var bar = el('div', 'lad2-bar ' + lvClass(m));
            bar.style.height = Math.max(4, Math.round(m / peak * 46)) + 'px';
            var num = el('div', 'lad2-barnum', m ? String(m) : '');
            col.appendChild(num); col.appendChild(bar);
            col.title = d + ' 最高 ' + m + ' 板';
            col.onclick = function () { state.date = d; render(root); };
            bars.appendChild(col);
        });
        tr.appendChild(bars);
        var axis = el('div', 'lad2-axis');
        axis.innerHTML = '<span>' + chrono[0].slice(5) + '</span><span>' + chrono[chrono.length - 1].slice(5) + '</span>';
        tr.appendChild(axis);
        root.appendChild(tr);
    }

    /* ---------- 今日梯队 ---------- */
    function renderToday(root, date) {
        var any = false;
        LEVELS.forEach(function (L) {
            var list = listOf(date, L.key);
            if (!list.length) return;
            any = true;
            var row = el('div', 'lad2-row');
            var pr = promoOf(L.n);
            var badge = el('div', 'lad2-badge ' + lvClass(L.n));
            badge.innerHTML = '<b>' + L.label + '</b><span>' + list.length + '只</span>' +
                (pr != null && date === state.dates[0] ? '<i>晋级' + pr + '%</i>' : '');
            row.appendChild(badge);
            var chips = el('div', 'lad2-chips');
            list.slice().sort(function (a, b) { return (Number(b.board_num) || 0) - (Number(a.board_num) || 0); })
                .forEach(function (s) {
                    var n = Number(s.board_num) || L.n;
                    var chip = el('div', 'lad2-chip ' + lvClass(n));
                    var q = (date === state.dates[0]) ? state.quotes[s.ticker] : null;
                    var pct = q && q.pct != null ? Number(q.pct) : null;
                    var seal = '';
                    if (s.seal_nextday === true) seal = '<i class="up">次日晋级</i>';
                    else if (s.seal_nextday === false) seal = '<i class="dn">次日断板</i>';
                    chip.innerHTML = '<span class="lad2-nm">' + s.name + '</span>' +
                        (n >= 7 ? '<span class="lad2-bn">' + n + '板</span>' : '') +
                        (pct != null ? '<span class="lad2-pct">' + T.fmtPct(pct) + '</span>' : '') + seal + alertTag(s);
                    chip.onclick = function () { openK(s); };
                    var add = el('span', 'lad2-add', '＋');
                    add.onclick = function (ev) { addPool(s, ev); };
                    chip.appendChild(add);
                    chips.appendChild(chip);
                });
            row.appendChild(chips);
            root.appendChild(row);
        });
        if (!any) {
            root.appendChild(el('div', 'tp-hint', date + ' 没有连板个股（全线断板或休市）'));
        }
        var fb = firstBoardCount();
        if (fb != null && date === state.dates[0]) {
            root.appendChild(el('div', 'lad2-first', '首板 ' + fb + ' 只 · 官方天梯只含 2 板及以上，首板明细未开放'));
        }
        root.appendChild(el('div', 'lad-foot', '点名字看K线 · ＋ 加入股票池 · 数据：同花顺官方连板天梯'));
    }

    /* ---------- 30日天梯矩阵 ---------- */
    function renderMatrix(root) {
        var chrono = state.dates.slice().reverse();
        var wrap = el('div', 'lad2-mwrap');
        var tb = el('table', 'lad2-matrix');
        var thead = el('thead');
        var hr = el('tr');
        hr.appendChild(el('th', 'lad2-mh', '板层'));
        chrono.forEach(function (d) {
            var th = el('th', null, d.slice(5).replace('-', '/'));
            if (d === state.dates[0]) th.className = 'latest';
            hr.appendChild(th);
        });
        thead.appendChild(hr); tb.appendChild(thead);
        var body = el('tbody');
        LEVELS.forEach(function (L) {
            var has = chrono.some(function (d) { return listOf(d, L.key).length; });
            if (!has) return;
            var tr = el('tr');
            var td0 = el('td', 'lad2-mlv ' + lvClass(L.n), L.label);
            tr.appendChild(td0);
            chrono.forEach(function (d) {
                var list = listOf(d, L.key);
                var td = el('td', 'lad2-mc' + (list.length ? ' ' + lvClass(L.n) : ''));
                list.slice(0, 5).forEach(function (s) {
                    var it = el('div', 'lad2-mi');
                    var dot = s.seal_nextday === true ? '<i class="up">●</i>' : (s.seal_nextday === false ? '<i class="dn">●</i>' : '');
                    it.innerHTML = dot + s.name + alertTag(s);
                    it.onclick = function () { openK(s); };
                    td.appendChild(it);
                });
                if (list.length > 5) td.appendChild(el('div', 'lad2-more', '+' + (list.length - 5)));
                tr.appendChild(td);
            });
            body.appendChild(tr);
        });
        tb.appendChild(body);
        wrap.appendChild(tb);
        root.appendChild(wrap);
        root.appendChild(el('div', 'lad-foot', '横滑看更多日期 · <i class="up">●</i> 次日晋级 <i class="dn">●</i> 次日断板 · 点名字看K线'));
        setTimeout(function () { wrap.scrollLeft = wrap.scrollWidth; }, 30);
    }

    function render(root) {
        root.innerHTML = '';
        var date = state.date && state.dates.indexOf(state.date) >= 0 ? state.date : pickDate();
        state.date = date;

        var head = el('div', 'lad-head');
        head.innerHTML = '<span class="lad-date">数据日 <b>' + (date || '—') + '</b></span>' +
            '<span class="lad-src">同花顺官方' + (state.at ? ' · ' + state.at : '') + '</span>';
        root.appendChild(head);

        var msg = el('div', 'hot-msg');
        root.appendChild(msg);
        if (state.loading) { msg.innerHTML = '<span class="tp-hint">加载中…</span>'; return; }
        if (state.error) {
            msg.innerHTML = '<span class="tp-hint err">' + state.error + '</span>';
            var b = el('div', 'kl-retry', '重试');
            b.style.marginTop = '10px';
            b.onclick = function () { window.__renderLadder(root, true); };
            msg.appendChild(b);
            return;
        }
        if (!state.dates.length) { msg.innerHTML = '<span class="tp-hint">暂无天梯数据</span>'; return; }
        msg.style.display = 'none';

        renderTop(root, date);

        var seg = el('div', 'lad2-seg');
        [['today', '今日梯队'], ['matrix', '30日天梯']].forEach(function (v) {
            var b = el('div', 'lad2-segb' + (state.view === v[0] ? ' on' : ''), v[1]);
            b.onclick = function () { state.view = v[0]; render(root); };
            seg.appendChild(b);
        });
        root.appendChild(seg);

        if (state.view === 'matrix') renderMatrix(root);
        else { renderToday(root, date); ensureQuotes(date, root); }
    }

    window.__renderLadder = function (container, force) {
        if (!container) return;
        if (force) state.date = '';
        render(container);
        if (state.loading) return;
        if (force || !state.dates.length) {
            state.loading = true; render(container);
            var done = function () { state.loading = false; render(container); };
            load(force).then(done, done);
        }
    };
})();
