/* ============================================================
   游资动向 · 题材雷达 (1.18.0)
   ① 打通题材 ↔ 涨停/龙虎：ths-index-list-by-stock 批量反查
   ② 相对强弱 / 量能：全市场概念涨幅中位数 + 自身20日均量
   ③ 全市场题材雷达：390概念 + 320行业指数快照排行
   数据源：同花顺官方金融数据API（需本机 Key）
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    var THS = window.__YZ_THS__;
    if (!T || !THS) return;

    var LS_SNAP = 'yz_radar_snap_v1';
    var LS_LINK = 'yz_radar_link_v1';
    var LS_HIST = 'yz_radar_hist_v1';
    var LS_TRACK = 'yz_rot_track';
    var CACHE_MS = 30 * 60 * 1000;          /* 盘中 30 分钟过期 */
    var TOP_N = 30;                         /* 只对榜前30拉历史，控制请求量 */

    var state = {
        boards: [], quotes: {}, medPct: 0, allPcts: [],
        link: { stats: {}, codeBoards: {}, upCount: 0, lhbCount: 0 },
        hist: {}, at: '', loading: false, tried: false, error: '',
        tab: 'lead', kind: 'all', query: '', histTried: false, expanded: {}, progress: ''
    };

    function el(tag, cls, html) { var d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
    function nowStr() { return T.pad(new Date().getHours()) + ':' + T.pad(new Date().getMinutes()); }
    function codeOf(s) { return String(s || '').split('.')[0].replace(/\D/g, ''); }
    function chunks(arr, n) { var o = []; for (var i = 0; i < arr.length; i += n) o.push(arr.slice(i, i + n)); return o; }
    function money(v) {
        var n = Number(v);
        if (!isFinite(n) || n <= 0) return '—';
        if (n >= 1e8) return (n / 1e8).toFixed(1) + '亿';
        if (n >= 1e4) return (n / 1e4).toFixed(0) + '万';
        return n.toFixed(0);
    }
    function pct(v) { return (v > 0 ? '+' : '') + Number(v || 0).toFixed(2) + '%'; }
    function median(arr) {
        if (!arr.length) return 0;
        var a = arr.slice(0).sort(function (x, y) { return x - y; });
        var m = Math.floor(a.length / 2);
        return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
    }
    function track() { return T.readJSON(LS_TRACK, []) || []; }
    function inTrack(code) { var f = false; track().forEach(function (x) { if (x.code === code) f = true; }); return f; }
    function addTrack(b) {
        var list = track();
        if (inTrack(b.code)) { T.toast('已在追踪名单'); return false; }
        list.push({ code: b.code, name: b.name, kind: b.kind, src: 'ths', at: Date.now() });
        T.writeJSON(LS_TRACK, list);
        T.toast('已加入追踪：' + b.name, 'ok');
        return true;
    }

    /* ---------- ③ 全市场指数快照 ---------- */
    function loadQuotes(force) {
        var c = T.readJSON(LS_SNAP, null);
        var fresh = c && c.at && (Date.now() - c.at < CACHE_MS) && c.quotes && Object.keys(c.quotes).length;
        if (!force && fresh) {
            state.quotes = c.quotes; state.medPct = c.medPct || 0; state.allPcts = c.allPcts || [];
            return Promise.resolve(state.quotes);
        }
        if (!THS.has()) { if (c && c.quotes) { state.quotes = c.quotes; state.medPct = c.medPct || 0; } return Promise.resolve(state.quotes); }
        return THS.boards(false).then(function (list) {
            state.boards = list || [];
            var codes = state.boards.map(function (b) { return b.code; });
            var q = {};
            return T.eachLimit(chunks(codes, 100), 3, function (group) {
                return THS.get('/api/a-share-index/prices/snapshot?thscodes=' + encodeURIComponent(group.join(',')), 18000, 0)
                    .then(function (d) {
                        ((d && d.item) || []).forEach(function (x) {
                            if (!x.thscode) return;
                            q[x.thscode] = {
                                pct: Number(x.price_change_ratio_pct) || 0,
                                price: Number(x.last_price) || 0,
                                turnover: Number(x.turnover) || 0,
                                volume: Number(x.volume) || 0
                            };
                        });
                    }).catch(function () {});
            }).then(function () {
                if (!Object.keys(q).length) throw new Error('指数快照返回为空');
                state.quotes = q;
                var conceptPcts = state.boards.filter(function (b) { return b.kind === 'concept' && q[b.code]; })
                    .map(function (b) { return q[b.code].pct; });
                state.allPcts = conceptPcts;
                state.medPct = median(conceptPcts);
                T.writeJSON(LS_SNAP, { at: Date.now(), quotes: q, medPct: state.medPct, allPcts: state.allPcts });
                return q;
            });
        }).catch(function () {
            if (c && c.quotes) { state.quotes = c.quotes; state.medPct = c.medPct || 0; state.allPcts = c.allPcts || []; }
            return state.quotes;
        });
    }

    /* ---------- ① 题材 ↔ 涨停/龙虎反查 ---------- */
    function latestSnap() {
        var best = null, bestD = '';
        try {
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (k && k.indexOf(T.LS_SNAP) === 0 && k.slice(T.LS_SNAP.length) > bestD) {
                    var v = T.readJSON(k, null);
                    if (v) { best = v; bestD = k.slice(T.LS_SNAP.length); }
                }
            }
        } catch (e) {}
        return best;
    }
    function mapUp(arr) {
        var out = [];
        (arr || []).forEach(function (x) {
            out.push({
                code: codeOf(x.ticker || x.thscode), name: x.name || '',
                boards: Number(x.continue_day_cnt) || 1,
                time: x.limit_up_time || '', seal: Number(x.seal_money) || 0,
                reason: x.limit_up_reason || '', src: 'ths'
            });
        });
        return out;
    }
    /* 情绪页把三池完整缓存在 yz_pulse_data_<日期>，优先复用，省一次请求 */
    function cachedPulseUp() {
        var best = null, bestD = '';
        try {
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (k && k.indexOf('yz_pulse_data_') === 0 && k.slice('yz_pulse_data_'.length) > bestD) {
                    var v = T.readJSON(k, null);
                    if (v && v.up && v.up.length) { best = v.up; bestD = k.slice('yz_pulse_data_'.length); }
                }
            }
        } catch (e) {}
        return best || [];
    }
    function poolStocks() {
        var P = window.__YZ_PULSE__;
        var live = (P && P.pools && P.pools().up) || [];
        var src = live.length ? live : cachedPulseUp();
        if (src.length) return Promise.resolve(mapUp(src));
        if (!THS.has()) {
            /* 未配 Key：回退本地东财涨停快照 */
            var snap = latestSnap(), out = [];
            ((snap && snap.zt) || []).forEach(function (x) {
                out.push({ code: String(x.code), name: x.name || '', boards: Number(x.lbc) || 1,
                    time: '', seal: Number(x.fund) || 0, reason: x.hybk || '', src: 'em' });
            });
            return Promise.resolve(out);
        }
        /* 情绪页预加载未完成时自己拉一次：不带 date_ms，服务端自动定位最近交易日 */
        return THS.get('/api/a-share/special-data/limit-up-pool?page=1&size=200&sort_field=continue_day_cnt&sort_dir=desc', 18000, 0)
            .then(function (d) { return mapUp((d && d.item) || []); })
            .catch(function () { return []; });
    }
    function lhbStocks() {
        var snap = latestSnap(), out = [];
        ((snap && snap.lhb) || []).forEach(function (x) {
            out.push({ code: String(x.code), name: x.name || '', net: Number(x.net) || 0 });
        });
        return out;
    }
    function fetchCodeBoards(codes) {
        var out = {};
        if (!THS.has() || !codes.length) return Promise.resolve(out);
        return T.eachLimit(chunks(codes, 100), 2, function (group) {
            return THS.get('/api/a-share-index/constituents/ths-index-list-by-stock?thscode=' + encodeURIComponent(group.join(',')), 20000, 0)
                .then(function (d) {
                    ((d && d.item) || []).forEach(function (x) {
                        var arr = [];
                        (x.index_list || []).forEach(function (b) {
                            /* 只保留与板块清单一致的概念/行业，排除地域与特色指数 */
                            if (b && b.thscode && (b.type === 'cn_concept' || b.type === 'industry')) arr.push(b.thscode);
                        });
                        out[codeOf(x.thscode)] = arr;
                    });
                }).catch(function () {});
        }).then(function () { return out; });
    }
    function loadLink(force) {
        var c = T.readJSON(LS_LINK, null);
        if (!force && c && c.at && Date.now() - c.at < CACHE_MS && c.stats) {
            state.link = c; return Promise.resolve(state.link);
        }
        if (!THS.has()) { if (c && c.stats) state.link = c; return Promise.resolve(state.link); }
        return poolStocks().then(function (ups) {
            var lhb = lhbStocks();
            var codes = [], seen = {};
            ups.concat(lhb).forEach(function (x) { if (x.code && !seen[x.code]) { seen[x.code] = 1; codes.push(THS.toThs(x.code)); } });
            if (!codes.length) return state.link;
            state.progress = '反查 ' + codes.length + ' 只标的所属题材…';
            return fetchCodeBoards(codes).then(function (cb) {
                var stats = {};
                function slot(code) {
                    if (!stats[code]) stats[code] = { zt: 0, net: 0, maxBoard: 0, leader: '', list: [] };
                    return stats[code];
                }
                ups.forEach(function (s) {
                    (cb[s.code] || []).forEach(function (bc) {
                        var o = slot(bc);
                        o.zt++;
                        o.list.push(s);
                        if (s.boards >= o.maxBoard) { o.maxBoard = s.boards; o.leader = s.name; }
                    });
                });
                lhb.forEach(function (s) {
                    (cb[s.code] || []).forEach(function (bc) { slot(bc).net += s.net; });
                });
                Object.keys(stats).forEach(function (k) {
                    stats[k].list.sort(function (a, b) { return b.boards - a.boards || (a.time || '').localeCompare(b.time || ''); });
                });
                state.link = { stats: stats, codeBoards: cb, upCount: ups.length, lhbCount: lhb.length, at: Date.now() };
                T.writeJSON(LS_LINK, state.link);
                state.progress = '';
                return state.link;
            }).catch(function () {
                state.progress = '';
                if (c && c.stats) state.link = c;
                return state.link;
            });
        });
    }

    /* ---------- ② 连涨天数 / 量能倍数（榜前30的历史K线） ---------- */
    function loadHist(codes) {
        var todo = codes.filter(function (c) { return !state.hist[c]; });
        if (!todo.length || !THS.has()) return Promise.resolve(state.hist);
        var end = Date.now(), start = end - 60 * 86400000;
        return T.eachLimit(chunks(todo, 10), 2, function (group) {
            return THS.get('/api/a-share-index/prices/historical-batch?thscodes=' + encodeURIComponent(group.join(',')) +
                '&interval=1d&start=' + start + '&end=' + end, 20000, 0)
                .then(function (d) {
                    ((d && d.item) || []).forEach(function (g) {
                        var bars = (g.item || []).map(function (b, i, a) {
                            var prev = i ? Number(a[i - 1].close_price) : 0;
                            var c = Number(b.close_price);
                            return { pct: prev > 0 ? (c / prev - 1) * 100 : 0, turnover: Number(b.turnover) || 0 };
                        });
                        if (bars.length < 5) return;
                        var streak = 0;
                        for (var i = bars.length - 1; i >= 0 && bars[i].pct > 0; i--) streak++;
                        var base = bars.slice(Math.max(0, bars.length - 21), bars.length - 1);
                        var avg = base.length ? base.reduce(function (a, b) { return a + b.turnover; }, 0) / base.length : 0;
                        state.hist[g.thscode] = {
                            streak: streak,
                            volRatio: avg > 0 && bars[bars.length - 1].turnover ? bars[bars.length - 1].turnover / avg : null
                        };
                    });
                }).catch(function () {});
        }).then(function () {
            T.writeJSON(LS_HIST, { at: Date.now(), hist: state.hist });
            return state.hist;
        });
    }

    function ensureLoaded(force) {
        if (state.loading) return Promise.resolve();
        if (!force && state.tried) return Promise.resolve();
        state.loading = true; state.tried = true; state.error = '';
        var h = T.readJSON(LS_HIST, null);
        if (h && h.hist) state.hist = h.hist;
        return Promise.all([loadQuotes(force), loadLink(force)]).then(function () {
            state.at = nowStr();
            state.boards = state.boards.length ? state.boards : (THS.boards ? [] : []);
            if (!Object.keys(state.quotes).length) state.error = '全市场指数快照未取到，检查 Key 权限或稍后刷新';
            state.loading = false;
            return state;
        }, function (e) {
            state.loading = false;
            state.error = '题材雷达加载失败：' + (e && e.message ? e.message : '网络异常');
            return state;
        });
    }

    /* ---------- 排行 ---------- */
    function rows() {
        var out = [];
        state.boards.forEach(function (b) {
            var q = state.quotes[b.code];
            if (!q) return;
            var s = state.link.stats[b.code] || {};
            var h = state.hist[b.code] || {};
            out.push({
                code: b.code, name: b.name, kind: b.kind,
                pct: q.pct, turnover: q.turnover, price: q.price,
                rs: q.pct - state.medPct,
                zt: s.zt || 0, net: s.net || 0, leader: s.leader || '', maxBoard: s.maxBoard || 0,
                streak: h.streak || 0, volRatio: h.volRatio,
                list: s.list || []
            });
        });
        var kw = state.query.trim();
        if (kw) out = out.filter(function (r) { return r.name.indexOf(kw) >= 0 || r.code.indexOf(kw) >= 0; });
        if (state.kind !== 'all') out = out.filter(function (r) { return r.kind === state.kind; });
        out.sort(function (a, b) {
            if (state.tab === 'streak') return (b.streak - a.streak) || (b.pct - a.pct);
            if (state.tab === 'vol') return ((b.volRatio || 0) - (a.volRatio || 0)) || (b.pct - a.pct);
            if (state.tab === 'zt') return (b.zt - a.zt) || (b.pct - a.pct);
            return b.pct - a.pct;
        });
        return out;
    }

    /* ---------- 渲染 ---------- */
    function render(container) {
        if (!container) return;
        /* 只重绘雷达专属容器，保留外层「我的追踪 / 全市场雷达」切换条 */
        var host = container.id === 'rdRoot' ? container : container.querySelector('#rdRoot');
        if (!host) { host = el('div', 'rd-root'); host.id = 'rdRoot'; container.appendChild(host); }
        host.innerHTML = '';
        var head = el('div', 'rd-head');
        head.innerHTML = '<div class="rd-title">全市场题材雷达 <span class="rd-count">' + state.boards.length + ' 板块</span></div>' +
            '<div class="rd-sub">' + (state.at ? state.at + ' 更新 · ' : '') +
            '概念中位数 <b class="' + T.signClass(state.medPct) + '">' + pct(state.medPct) + '</b>' +
            ' · 涨停反查 <b>' + state.link.upCount + '</b> 只 / 龙虎 <b>' + state.link.lhbCount + '</b> 只' +
            ' <span class="rd-refresh">刷新</span></div>';
        head.querySelector('.rd-refresh').onclick = function () {
            state.tried = false; state.histTried = false; state.hist = {};
            ensureLoaded(true).then(function () { render(container); });
            render(container);
        };
        host.appendChild(head);

        var tabs = el('div', 'rd-seg');
        [['lead', '今日领涨'], ['streak', '连涨天数'], ['vol', '放量'], ['zt', '涨停家数']].forEach(function (x) {
            var b = el('div', 'rd-segb' + (state.tab === x[0] ? ' on' : ''), x[1]);
            b.onclick = function () { state.tab = x[0]; state.histTried = false; state.expanded = {}; render(container); };
            tabs.appendChild(b);
        });
        host.appendChild(tabs);
        var kinds = el('div', 'rd-seg sub');
        [['all', '全部'], ['concept', '概念'], ['industry', '行业']].forEach(function (x) {
            var b = el('div', 'rd-segb' + (state.kind === x[0] ? ' on' : ''), x[1]);
            b.onclick = function () { state.kind = x[0]; state.expanded = {}; render(container); };
            kinds.appendChild(b);
        });
        host.appendChild(kinds);

        var inp = el('input', 'rd-inp');
        inp.type = 'text'; inp.placeholder = '筛选题材名 / 代码'; inp.value = state.query;
        inp.oninput = function () { state.query = inp.value; renderList(list, host); };
        host.appendChild(inp);
        var list = el('div', 'rd-list');
        host.appendChild(list);
        renderList(list, host);

        /* 连涨/放量排序需要历史K线，按需拉榜前30，完成后重绘一次 */
        if (!state.histTried && !state.loading && THS.has()) {
            state.histTried = true;
            var codes = rows().slice(0, TOP_N).map(function (r) { return r.code; });
            loadHist(codes).then(function () { renderList(list, host); }).catch(function () {});
        }
    }
    function renderList(list, container) {
        list.innerHTML = '';
        if (state.loading) { list.innerHTML = '<div class="rd-empty">' + (state.progress || '加载全市场板块…') + '</div>'; return; }
        if (state.error) { list.innerHTML = '<div class="rd-empty err">' + esc(state.error) + '</div>'; return; }
        var arr = rows();
        if (!arr.length) { list.innerHTML = '<div class="rd-empty">暂无板块数据，点右上「刷新」重试，或到「我的」确认数据源 Key</div>'; return; }
        arr.slice(0, 40).forEach(function (r, i) {
            var h = state.hist[r.code] || {};
            var it = el('div', 'rd-item' + (state.expanded[r.code] ? ' on' : ''));
            it.innerHTML = '<div class="rd-r1"><span class="rd-rank">' + (i + 1) + '</span>' +
                '<b class="rd-nm">' + esc(r.name) + '</b>' +
                '<i class="rd-kind ' + r.kind + '">' + (r.kind === 'industry' ? '行业' : '概念') + '</i>' +
                (r.zt ? '<i class="rd-zt">' + r.zt + '涨停</i>' : '') +
                '<span class="rd-pct ' + T.signClass(r.pct) + '">' + pct(r.pct) + '</span></div>' +
                '<div class="rd-r2">相对强弱 <b class="' + T.signClass(r.rs) + '">' + pct(r.rs) + '</b>' +
                ' · 成交 ' + money(r.turnover) +
                ' · 连涨 <b>' + (r.streak || '—') + '</b> 天' +
                ' · 量能 <b>' + (r.volRatio != null ? r.volRatio.toFixed(2) + '×' : '—') + '</b>' +
                (r.maxBoard ? ' · 最高 <b>' + r.maxBoard + '板</b>' : '') + '</div>';
            var add = el('span', 'rd-add' + (inTrack(r.code) ? ' done' : ''), inTrack(r.code) ? '已追踪' : '＋追踪');
            add.onclick = function (ev) {
                ev.stopPropagation();
                if (addTrack(r)) {
                    add.textContent = '已追踪'; add.classList.add('done');
                    if (window.__renderRotation) T.toast('已加入「我的追踪」，切回去即可查看', 'ok');
                }
            };
            it.querySelector('.rd-r1').appendChild(add);
            it.onclick = function () {
                if (state.expanded[r.code]) { state.expanded[r.code] = false; renderList(list, container); return; }
                state.expanded = {}; state.expanded[r.code] = true;
                renderList(list, container);
            };
            list.appendChild(it);
            if (state.expanded[r.code]) {
                var ex = el('div', 'rd-ex');
                var ladder = r.list || [];
                ex.innerHTML = '<div class="rd-ex-t">今日涨停梯队（同花顺反查 · ' + ladder.length + ' 只）' +
                    (r.net ? ' · 龙虎净额 <b class="' + T.signClass(r.net) + '">' + T.fmtMoney(r.net) + '</b>' : '') + '</div>';
                if (!ladder.length) ex.appendChild(el('div', 'rd-ex-none', '该板块今日无涨停标的，或题材反查尚未完成'));
                ladder.forEach(function (s) {
                    var row = el('div', 'rd-ex-row');
                    var reason = String(s.reason || '').trim();
                    row.innerHTML = '<b>' + esc(s.name || s.code) + '</b><span>' + s.code + '</span>' +
                        '<i class="rd-ex-b">' + (s.boards || 1) + '板</i>' +
                        '<span class="rd-ex-tm">' + esc(s.time || '—') + '</span>' +
                        '<span class="rd-ex-sl">' + money(s.seal) + '</span>' +
                        '<span class="rd-ex-rs">' + esc(reason || '—') + '</span>';
                    row.onclick = function (ev) {
                        ev.stopPropagation();
                        if (window.__showKline) window.__showKline(s.code, s.name || s.code);
                    };
                    ex.appendChild(row);
                });
                list.appendChild(ex);
            }
        });
        list.appendChild(el('div', 'rd-note',
            '口径：同花顺官方概念/行业指数快照（盘中 30 分钟缓存）；相对强弱 = 板块涨幅 − 概念涨幅中位数；' +
            '连涨/量能仅对榜前 30 拉历史K线计算。涨停梯队来自个股反查所属板块，与东财概念名口径不同。仅供复盘研究。'));
    }

    window.__YZ_RADAR__ = {
        ensureLoaded: ensureLoaded,
        stats: function () { return state.link.stats; },
        boardStats: function (code) { return state.link.stats[code] || null; },
        ztLadder: function (code) { return (state.link.stats[code] && state.link.stats[code].list) || []; },
        codeBoards: function () { return state.link.codeBoards; },
        medPct: function () { return state.allPcts.length ? state.medPct : null; },
        quotes: function () { return state.quotes; },
        boards: function () { return state.boards; },
        rows: rows, render: render,
        loading: function () { return state.loading; },
        diag: function () {
            return Promise.all([
                THS.get('/api/a-share-index/catalog/ths-index-list?tag=cn_concept', 15000, 0)
                    .then(function (d) { return ((d && d.item) || []).length + ' 个概念'; }),
                THS.get('/api/a-share-index/prices/snapshot?thscodes=885431.TI,881101.TI', 15000, 0)
                    .then(function (d) { return ((d && d.item) || []).length + ' 条快照'; }),
                THS.get('/api/a-share-index/constituents/ths-index-list-by-stock?thscode=600519.SH,000858.SZ', 15000, 0)
                    .then(function (d) { return ((d && d.item) || []).length + ' 只反查'; }),
                THS.get('/api/a-share-index/prices/historical-batch?thscodes=885431.TI,881101.TI&interval=1d&start=' +
                    (Date.now() - 60 * 86400000) + '&end=' + Date.now(), 20000, 0)
                    .then(function (d) { return ((d && d.item) || []).length + ' 组日线'; })
            ]);
        }
    };
})();
