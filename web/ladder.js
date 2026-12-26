/* ============================================================
   游资动向 · 连板天梯
   明细主源：东财涨停池 push2ex（JSONP，绕开无 CORS 头的问题）
   统计增强：同花顺官方 limit-up-statistics（封板率/炸板/晋级率）
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    var LS = 'yz_ladder_';
    var EM = 'https://push2ex.eastmoney.com/getTopicZTPool';
    var UT = '7eea3edcaed734bea9cbfc24409ed989';

    var state = { date: '', usedDate: '', pool: [], stat: null, loading: false, error: '', at: '', open1: false, src: '' };

    function el(tag, cls, html) {
        var d = document.createElement(tag);
        if (cls) d.className = cls;
        if (html != null) d.innerHTML = html;
        return d;
    }
    function ymd(d) { return d.replace(/-/g, ''); }
    function prevDay(d) {
        var t = new Date(d + 'T00:00:00+08:00');
        do { t = new Date(t.getTime() - 86400000); } while (t.getUTCDay() === 0 || t.getUTCDay() === 6);
        return t.toISOString().slice(0, 10);
    }
    function hhmm(v) {
        var s = String(v || 0);
        while (s.length < 6) s = '0' + s;
        return s.slice(0, 2) + ':' + s.slice(2, 4);
    }
    function levelName(n) { return n >= 5 ? '5板以上' : n + '板'; }

    function emPool(date) {
        var url = EM + '?ut=' + UT + '&dpt=wz.ztzt&Pageindex=0&pagesize=600&sort=fbt%3Aasc&date=' + ymd(date);
        return T.jsonp(url, 12000).then(function (j) {
            var d = j && j.data;
            return (d && d.pool) || [];
        });
    }

    function thsStat() {
        var THS = window.__YZ_THS__;
        if (!THS || !THS.has()) return Promise.resolve(null);
        return THS.get('/api/a-share/special-data/limit-up-statistics', 15000)
            .then(function (d) { return d || null; }).catch(function () { return null; });
    }

    function load(force) {
        var date = T.currentDate();
        state.date = date;
        var ck = LS + date;
        if (!force) {
            var c = T.readJSON(ck, null);
            if (c && c.pool && c.pool.length) {
                state.pool = c.pool; state.stat = c.stat || null; state.usedDate = c.usedDate || date;
                state.at = c.at || ''; state.error = ''; state.src = c.src || '东财';
                return Promise.resolve();
            }
        }
        state.loading = true; state.error = '';
        var chain = Promise.resolve([]);
        var tried = date, steps = 0;
        function attempt(d) {
            return emPool(d).then(function (pool) {
                if (pool.length || steps >= 6) return { pool: pool, used: d };
                steps++; tried = prevDay(tried);
                return attempt(tried);
            });
        }
        chain = attempt(date).then(function (r) {
            if (!r.pool.length) throw new Error('近几个交易日都没有涨停池数据（接口异常或休市）');
            state.pool = r.pool; state.usedDate = r.used; state.src = '东财';
            return thsStat();
        }).then(function (stat) {
            state.stat = stat;
            state.loading = false;
            state.at = T.pad(new Date().getHours()) + ':' + T.pad(new Date().getMinutes());
            T.writeJSON(ck, { pool: state.pool, stat: stat, usedDate: state.usedDate, at: state.at, src: state.src });
        }).catch(function (e) {
            state.loading = false;
            state.error = '连板天梯加载失败：' + (e && e.message ? e.message : '网络异常');
            throw e;
        });
        return chain;
    }

    function groups() {
        var g = {};
        state.pool.forEach(function (s) {
            var n = Math.max(1, Number(s.lbc) || 1);
            var k = n >= 5 ? 5 : n;
            (g[k] = g[k] || []).push(s);
        });
        Object.keys(g).forEach(function (k) {
            g[k].sort(function (a, b) { return (Number(b.fund) || 0) - (Number(a.fund) || 0); });
        });
        return g;
    }

    function promoOf(level) {
        var s = state.stat;
        if (!s || !s.page_boards) return null;
        var map = { 2: 'two', 3: 'three', 4: 'four', 5: 'five_plus' };
        var want = map[level];
        var hit = null;
        s.page_boards.forEach(function (b) { if (b.board_level === want) hit = b; });
        if (!hit || hit.promotion_rate == null) return null;
        return Math.round(Number(hit.promotion_rate) * 100);
    }

    function render(root) {
        root.innerHTML = '';
        var head = el('div', 'lad-head');
        var note = state.usedDate && state.usedDate !== state.date
            ? state.date + ' 无数据，已回退到 <b>' + state.usedDate + '</b>'
            : '交易日 <b>' + (state.usedDate || state.date) + '</b>';
        head.innerHTML = '<span class="lad-date">' + note + '</span>' +
            '<span class="lad-src">明细 东财' + (state.stat ? ' · 统计 同花顺' : '') + (state.at ? ' · ' + state.at : '') + '</span>';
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
        if (!state.pool.length) { msg.innerHTML = '<span class="tp-hint">暂无涨停数据</span>'; return; }
        msg.style.display = 'none';

        /* 统计条 */
        var g = groups();
        var total = state.pool.length;
        var lb = state.pool.filter(function (s) { return (Number(s.lbc) || 1) >= 2; }).length;
        var maxb = state.pool.reduce(function (m, s) { return Math.max(m, Number(s.lbc) || 1); }, 1);
        var zb = state.pool.filter(function (s) { return (Number(s.zbc) || 0) > 0; }).length;
        var st = state.stat;
        var sum = el('div', 'lad-sum');
        var cells = [
            ['涨停', st ? st.limit_up_stock_count : total],
            ['连板', lb],
            ['最高', maxb + '板'],
            ['炸板', st ? st.open_stock_count : zb],
            ['封板率', st && st.seal_rate != null ? Math.round(st.seal_rate * 100) + '%' : '—']
        ];
        cells.forEach(function (c) {
            var d = el('div', 'lad-cell');
            d.innerHTML = '<b>' + c[1] + '</b><span>' + c[0] + '</span>';
            sum.appendChild(d);
        });
        root.appendChild(sum);
        if (st && st.touched_limit_up_stock_count) {
            root.appendChild(el('div', 'lad-note', '触板 ' + st.touched_limit_up_stock_count + ' 只 · 晋级率见各层标题（同花顺官方统计）'));
        }

        /* 天梯：从高板到首板 */
        var keys = Object.keys(g).map(Number).sort(function (a, b) { return b - a; });
        keys.forEach(function (k) {
            var list = g[k];
            var pr = promoOf(k);
            var gh = el('div', 'lad-gh');
            gh.innerHTML = '<span class="lad-lv">' + levelName(k) + '</span>' +
                '<span class="lad-cnt">' + list.length + ' 只</span>' +
                (pr != null ? '<span class="lad-pr">晋级率 ' + pr + '%</span>' : '');
            if (k === 1) {
                var tg = el('span', 'lad-toggle', state.open1 ? '收起' : '展开');
                gh.appendChild(tg);
                gh.style.cursor = 'pointer';
                gh.onclick = function () { state.open1 = !state.open1; render(root); };
            }
            root.appendChild(gh);
            if (k === 1 && !state.open1) {
                var names = list.slice(0, 6).map(function (s) { return s.n; }).join(' · ');
                root.appendChild(el('div', 'lad-peek', names + (list.length > 6 ? ' …' : '')));
                return;
            }
            list.forEach(function (s) {
                var card = el('div', 'lad-card');
                var pct = Number(s.zdp) || 0;
                var tj = s.zttj ? (s.zttj.days + '天' + s.zttj.ct + '板') : '';
                card.innerHTML =
                    '<div class="lad-r1">' +
                        '<span class="lad-nm">' + s.n + '</span>' +
                        '<span class="lad-cd">' + s.c + '</span>' +
                        '<span class="lad-badge">' + (Number(s.lbc) || 1) + '板</span>' +
                        '<span class="lad-pct ' + T.signClass(pct) + '">' + T.fmtPct(pct) + '</span>' +
                    '</div>' +
                    '<div class="lad-r2">' +
                        '<span>封单 <b>' + T.fmtMoney(s.fund) + '</b></span>' +
                        '<span>炸板 <b class="' + ((Number(s.zbc) || 0) > 0 ? 'down' : '') + '">' + (Number(s.zbc) || 0) + '</b>次</span>' +
                        '<span>首封 ' + hhmm(s.fbt) + '</span>' +
                        '<span>换手 ' + (Number(s.hs) || 0).toFixed(1) + '%</span>' +
                    '</div>' +
                    '<div class="lad-r3">' +
                        '<span class="lad-ind">' + (s.hybk || '') + '</span>' +
                        (tj ? '<span class="lad-tj">' + tj + '</span>' : '') +
                        '<span class="lad-amt">成交 ' + T.fmtMoney(s.amount) + '</span>' +
                    '</div>';
                card.onclick = function () { if (window.__showKline) window.__showKline(s.c, s.n); };
                var add = el('div', 'lad-add', '＋池');
                add.onclick = function (ev) {
                    ev.stopPropagation();
                    if (window.__YZ_POOL__ && window.__YZ_POOL__.add) {
                        var ok = window.__YZ_POOL__.add(s.c, s.n);
                        T.toast(ok ? ('已加入股票池：' + s.n) : (s.n + ' 已在池中'), ok ? 'ok' : '');
                    } else T.toast('股票池模块未加载', 'err');
                };
                card.appendChild(add);
                root.appendChild(card);
            });
        });
        root.appendChild(el('div', 'lad-foot', '点卡片看K线 · ＋池 加入股票池 · 同层按封单金额排序'));
    }

    window.__renderLadder = function (container, force) {
        if (!container) return;
        render(container);
        if (state.loading) return;
        if (force || !state.pool.length) {
            state.loading = true; render(container);
            load(force).then(function () { render(container); }, function () { render(container); });
        }
    };
})();
