/* ============================================================
   游资动向 · 题材轮动矩阵 (1.18.0)
   我的追踪：自己指定要盯的题材（机器人概念 / 旅游及酒店 …）
   热力矩阵：行=题材，列=近12/20/30交易日（红涨绿跌）
   节奏卡：连调天数 vs 自身60日主升间隔均值 → 轮动窗口
   ① 涨停/龙虎归属改由 radar.js 用同花顺反查真实题材（不再靠东财概念名匹配）
   ② 相对强弱（减概念涨幅中位数）+ 量能倍数（20日均量）参与回流确认与间隔计算
   ③ 全市场题材雷达（radar.js）作为第二个子页签
   数据源：同花顺官方金融数据API（概念/行业指数清单 + 指数日K，需本地Key）
           未配置Key时回退东财板块接口
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    if (!T) return;

    var API_KLINE = 'https://push2his.eastmoney.com/api/qt/stock/kline/get';
    var API_CONCEPT = 'https://push2.eastmoney.com/api/qt/clist/get';
    var THS_BASE = 'https://fuyao.aicubes.cn';
    var LS_ROTK = 'yz_rotk_';
    var LS_RANK = 'yz_rot_rank_';
    var LS_MODE = 'yz_rot_mode';
    var LS_TRACK = 'yz_rot_track';
    var LS_THS_BOARDS = 'yz_ths_boards_v1';
    var R = window.__YZ_RADAR__;

    /* 一次性迁移：默认进入「我的追踪」 */
    if (!T.readJSON('yz_rot_mig2', false)) {
        T.writeJSON(LS_MODE, 'mine');
        T.writeJSON('yz_rot_mig2', true);
    }

    var state = {
        themes: [], loading: false, error: '', updatedAt: '', expanded: {}, progress: '',
        mode: 'mine', days: 12,
        picker: false, query: '', boards: [], boardsLoading: false, boardsErr: '', boardsTried: false
    };

    function el(tag, cls, html) { var d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }
    function keyOf(t) { return t.src + ':' + t.code; }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }

    /* ---------- 同花顺官方接口 ---------- */
    function thsKey() { return String(T.readJSON('yz_ths_key', '') || '').trim(); }
    function hasThs() { return !!thsKey(); }
    function thsGet(path, ms) {
        ms = ms || 15000;
        var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
        var timer = setTimeout(function () { if (ctl) { try { ctl.abort(); } catch (e) {} } }, ms);
        var opt = { cache: 'no-store', credentials: 'omit', headers: { 'X-api-key': thsKey() } };
        if (ctl) opt.signal = ctl.signal;
        return fetch(THS_BASE + path, opt).then(function (r) {
            clearTimeout(timer);
            if (r.status === 429) throw new Error('接口限流，稍后再试');
            return r.json();
        }).then(function (j) {
            if (!j || j.code !== 0) throw new Error((j && j.message) || '接口返回异常');
            return j.data;
        }).catch(function (e) { clearTimeout(timer); throw e; });
    }
    function msToDate(ms) { return new Date(Number(ms) + 8 * 3600000).toISOString().slice(0, 10); }

    /* 概念 + 行业全量清单（供搜索添加） */
    function thsBoards(force) {
        var c = T.readJSON(LS_THS_BOARDS, null);
        if (!force && c && c.date === T.todayKey() && c.list && c.list.length) return Promise.resolve(c.list);
        if (!hasThs()) return Promise.resolve((c && c.list) || []);
        return Promise.all([
            thsGet('/api/a-share-index/catalog/ths-index-list?tag=cn_concept'),
            thsGet('/api/a-share-index/catalog/ths-index-list?tag=industry')
        ]).then(function (r) {
            var list = [];
            (r[0].item || []).forEach(function (x) { list.push({ code: x.thscode, name: x.name, kind: 'concept', src: 'ths' }); });
            (r[1].item || []).forEach(function (x) { list.push({ code: x.thscode, name: x.name, kind: 'industry', src: 'ths' }); });
            T.writeJSON(LS_THS_BOARDS, { date: T.todayKey(), list: list });
            return list;
        }).catch(function (e) {
            if (c && c.list && c.list.length) return c.list;   /* 拉取失败用旧清单，仍可选题材 */
            throw e;
        });
    }

    /* 东财清单（未配Key时的兜底搜索源） */
    function emBoards() {
        return T.loadConceptMeta().then(function (m) {
            var list = [];
            Object.keys(m.map || {}).forEach(function (bk) { list.push({ code: bk, name: m.map[bk], kind: 'concept', src: 'em' }); });
            Object.keys(m.ind || {}).forEach(function (bk) { list.push({ code: bk, name: m.ind[bk], kind: 'industry', src: 'em' }); });
            return list;
        }).catch(function () { return []; });
    }

    function loadBoards(force) {
        state.boardsLoading = true; state.boardsErr = '';
        var p = hasThs() ? thsBoards(force) : emBoards();
        return p.then(function (list) {
            state.boards = list || [];
            state.boardsLoading = false;
            if (!state.boards.length) state.boardsErr = hasThs() ? '板块清单拉取失败，点重试' : '未配置数据源Key且东财清单不可用';
            return state.boards;
        }, function (e) {
            state.boardsLoading = false;
            state.boardsErr = '板块清单拉取失败：' + (e && e.message ? e.message : '网络异常');
            return [];
        });
    }

    /* ---------- 追踪名单 ---------- */
    function track() { return T.readJSON(LS_TRACK, []) || []; }
    function inTrack(code) { var f = false; track().forEach(function (x) { if (x.code === code) f = true; }); return f; }
    function addTrack(item) {
        var list = track();
        if (inTrack(item.code)) { T.toast('已在追踪名单'); return false; }
        list.push({ code: item.code, name: item.name, kind: item.kind, src: item.src, at: Date.now() });
        T.writeJSON(LS_TRACK, list);
        T.toast('已加入追踪：' + item.name, 'ok');
        return true;
    }
    function removeTrack(code, name) {
        return T.confirm('不再追踪「' + name + '」？', '移除', '取消').then(function (ok) {
            if (!ok) return false;
            T.writeJSON(LS_TRACK, track().filter(function (x) { return x.code !== code; }));
            T.toast('已移除：' + name);
            return true;
        });
    }

    /* ---------- 快照工具（涨停 / 龙虎榜，按东财概念名匹配） ---------- */
    function allSnaps() {
        var out = {};
        try {
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (k && k.indexOf(T.LS_SNAP) === 0) {
                    var d = k.slice(T.LS_SNAP.length);
                    var v = T.readJSON(k, null);
                    if (v) out[d] = v;
                }
            }
        } catch (e) {}
        return out;
    }
    function latestSnap(snaps) {
        var keys = Object.keys(snaps).sort();
        return keys.length ? { date: keys[keys.length - 1], data: snaps[keys[keys.length - 1]] } : null;
    }
    function conceptCount(snap, name, stockMap) {
        if (!snap || !snap.zt) return 0;
        var n = 0;
        snap.zt.forEach(function (s) { if ((stockMap[String(s.code)] || []).indexOf(name) >= 0) n++; });
        return n;
    }
    function conceptNet(snap, name, stockMap) {
        if (!snap || !snap.lhb) return 0;
        var net = 0;
        snap.lhb.forEach(function (s) { if ((stockMap[String(s.code)] || []).indexOf(name) >= 0) net += Number(s.net) || 0; });
        return net;
    }
    function conceptLeader(snap, name, stockMap) {
        if (!snap || !snap.zt) return '';
        var best = null;
        snap.zt.forEach(function (s) {
            if ((stockMap[String(s.code)] || []).indexOf(name) >= 0) { if (!best || (s.lbc || 1) > (best.lbc || 1)) best = s; }
        });
        return best ? best.name : '';
    }


    /* ---------- K线 ---------- */
    function thsKlineBatch(codes) {
        var end = Date.now(), start = end - 240 * 86400000;
        var path = '/api/a-share-index/prices/historical-batch?thscodes=' + encodeURIComponent(codes.join(',')) +
            '&interval=1d&start=' + start + '&end=' + end;
        return thsGet(path, 20000).then(function (d) {
            var out = {};
            (d.item || []).forEach(function (g) {
                var bars = [], prev = null;
                (g.item || []).forEach(function (b) {
                    var c = Number(b.close_price);
                    if (prev != null && prev > 0) bars.push({
                        date: msToDate(b.date_ms), close: c, pct: (c / prev - 1) * 100,
                        turnover: Number(b.turnover) || 0
                    });
                    prev = c;
                });
                if (bars.length) out[g.thscode] = bars;
            });
            return out;
        });
    }
    function fetchSectorKline(bk) {
        var url = API_KLINE + '?secid=90.' + bk + '&klt=101&fqt=1&lmt=80&end=20500101' +
            '&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&_=' + Date.now();
        return T.fetchJSON(url, 12000).then(function (j) {
            var d = j && j.data;
            if (!d || !d.klines) return null;
            return d.klines.map(function (line) { var a = line.split(','); return { date: a[0], close: +a[2], pct: +a[8] }; });
        }).catch(function () { return null; });
    }

    /* 取 win 中第 k 根之前的 n 根成交额均值（用于量能确认） */
    function avgTurnover(win, k, n) {
        var a = win.slice(Math.max(0, k - n), k), s = 0, c = 0;
        a.forEach(function (b) { if (b && b.turnover > 0) { s += b.turnover; c++; } });
        return c ? s / c : 0;
    }
    function analyze(bars, ctx) {
        ctx = ctx || {};
        var n = bars.length, last = bars[n - 1], todayPct = last.pct;
        var consecNeg = 0;
        for (var i = n - 1; i >= 0 && bars[i].pct < 0; i--) consecNeg++;
        var negBefore = 0;
        for (var j = n - 2; j >= 0 && bars[j].pct < 0; j--) negBefore++;
        var win = bars.slice(Math.max(0, n - 60)), mainIdx = [];
        win.forEach(function (b, k) {
            var up = b.pct >= 2;
            /* 明显缩量的阳线不算「主升日」，避免普涨日 / 无量反弹把主升间隔算短 */
            if (up && b.turnover > 0) {
                var base = avgTurnover(win, k, 20);
                if (base > 0 && b.turnover < base * 0.8) up = false;
            }
            if (up) mainIdx.push(k);
        });
        var gaps = [];
        for (var k = 1; k < mainIdx.length; k++) gaps.push(mainIdx[k] - mainIdx[k - 1]);
        var avgInterval = gaps.length ? gaps.reduce(function (a, b) { return a + b; }, 0) / gaps.length : 5;
        var threshold = Math.max(2, Math.round(avgInterval * 0.8));
        var base20 = avgTurnover(bars, n - 1, 20);
        var volRatio = (base20 > 0 && last.turnover > 0) ? last.turnover / base20 : null;
        var medPct = (ctx.rs == null) ? null : ctx.rs;
        var rs = (medPct == null) ? null : todayPct - medPct;
        var st, cls;
        if (todayPct >= 2 && (rs == null || rs > 0)) { st = '主升中'; cls = 'rot-s-up'; }
        else if (todayPct >= 2) { st = '普涨跟涨'; cls = 'rot-s-mid'; }
        else if (todayPct > 0 && negBefore >= 2) { st = '回流首日'; cls = 'rot-s-back'; }
        else if (consecNeg >= threshold) { st = '轮动窗口'; cls = 'rot-s-window'; }
        else if (consecNeg === 0) { st = '分歧'; cls = 'rot-s-mid'; }
        else { st = '调整第' + consecNeg + '天'; cls = 'rot-s-adj'; }
        return {
            todayPct: todayPct, consecNeg: consecNeg, negBefore: negBefore,
            avgInterval: avgInterval, threshold: threshold, state: st, stateCls: cls,
            volRatio: volRatio, rs: rs, medPct: medPct,
            lastD: bars.slice(-state.days), bars: bars
        };
    }

    /* ---------- 加载 ---------- */
    function load(force, onProgress) {
        state.loading = true; state.error = '';
        var snaps = allSnaps();
        var stockMap = T.readJSON('yz_stock_concept_v2', {}) || {};
        var today = T.todayKey();
        var snapToday = snaps[today] || null;
        var snapDates = Object.keys(snaps).sort(), yestDate = null;
        for (var i = snapDates.length - 1; i >= 0; i--) { if (snapDates[i] < today) { yestDate = snapDates[i]; break; } }
        var snapYest = yestDate ? snaps[yestDate] : null;

        var themes = track().map(function (x) { return { name: x.name, code: x.code, kind: x.kind, src: x.src || 'em' }; });
        if (!themes.length) { state.themes = []; state.loading = false; state.progress = ''; return Promise.resolve(); }

        var metaP = T.loadConceptMeta().catch(function () { return T.readJSON('yz_concept_meta_v2', {}) || {}; });
        /* 雷达：全市场快照 + 题材↔涨停/龙虎反查（失败不拖垮轮动矩阵） */
        var radarP = R ? R.ensureLoaded(false).catch(function () {}) : Promise.resolve();

        return Promise.all([metaP, radarP]).then(function (mr) {
            var meta = mr[0] || {};
            var cacheKey = LS_ROTK + today;
            var cache = force ? null : T.readJSON(cacheKey, null);
            /* 缓存带 v2 + 30 分钟过期：盘中不再一整天显示旧数据 */
            var valid = cache && cache.v === 2 && cache.at && (Date.now() - cache.at < 30 * 60 * 1000);
            var kmap = valid ? (cache.kmap || {}) : {};
            var todo = themes.filter(function (t) { return !kmap[keyOf(t)]; });
            var thsTodo = todo.filter(function (t) { return t.src === 'ths'; });
            var emTodo = todo.filter(function (t) { return t.src !== 'ths'; });
            state.progress = '拉取 ' + todo.length + ' 个题材K线…'; if (onProgress) onProgress();

            var chunks = [];
            for (var c = 0; c < thsTodo.length; c += 10) chunks.push(thsTodo.slice(c, c + 10));
            var pThs = T.eachLimit(chunks, 2, function (group) {
                return thsKlineBatch(group.map(function (t) { return t.code; })).then(function (m) {
                    Object.keys(m).forEach(function (code) { kmap['ths:' + code] = m[code]; });
                }).catch(function () {});
            });
            var pEm = T.eachLimit(emTodo, 4, function (t) {
                return fetchSectorKline(t.code).then(function (bars) { if (bars && bars.length) kmap['em:' + t.code] = bars; });
            });

            return Promise.all([pThs, pEm]).then(function () {
                T.writeJSON(cacheKey, { v: 2, at: Date.now(), kmap: kmap });
                var medPct = R ? R.medPct() : null;
                var result = [];
                themes.forEach(function (t) {
                    var bars = kmap[keyOf(t)];
                    if (!bars || bars.length < 5) return;
                    var a = analyze(bars, { rs: medPct });
                    a.name = t.name; a.code = t.code; a.src = t.src; a.kind = t.kind;
                    a.tracked = inTrack(t.code);
                    /* 同花顺题材改用反查的真实归属；东财题材仍用概念名匹配 */
                    var st = (t.src === 'ths' && R) ? R.boardStats(t.code) : null;
                    a.official = !!(t.src === 'ths' && R && R.codeBoards && Object.keys(R.codeBoards()).length);
                    a.todayCount = st ? st.zt : conceptCount(snapToday, t.name, stockMap);
                    a.yestCount = conceptCount(snapYest, t.name, stockMap);
                    a.todayNet = st ? st.net : conceptNet(snapToday, t.name, stockMap);
                    a.ladder = (t.src === 'ths' && R) ? R.ztLadder(t.code) : [];
                    a.snaps = snaps; a.stockMap = stockMap;
                    result.push(a);
                });
                if (state.mode !== 'mine') {
                    result.sort(function (x, y) {
                        var wx = x.state === '轮动窗口' ? 1 : 0, wy = y.state === '轮动窗口' ? 1 : 0;
                        if (wx !== wy) return wy - wx;
                        return y.consecNeg - x.consecNeg;
                    });
                }
                state.themes = result;
                state.updatedAt = T.pad(new Date().getHours()) + ':' + T.pad(new Date().getMinutes());
                state.loading = false; state.progress = '';
                if (!result.length && themes.length) state.error = '题材K线拉取失败，点右上刷新重试';
            });
        }).catch(function (e) {
            state.loading = false; state.progress = '';
            state.error = '轮动分析失败：' + (e && e.message ? e.message : '网络异常');
            throw e;
        });
    }

    /* ---------- 渲染 ---------- */
    function heatColor(pct) {
        var a = Math.min(1, Math.abs(pct) / 4);
        if (pct > 0) return 'rgba(239,83,80,' + (0.18 + a * 0.72).toFixed(2) + ')';
        if (pct < 0) return 'rgba(38,166,154,' + (0.18 + a * 0.72).toFixed(2) + ')';
        return 'rgba(120,120,120,0.15)';
    }

    function render(root) {
        root.innerHTML = '';
        var mine = state.mode === 'mine';
        var n = track().length;
        var winCnt = 0, adjCnt = 0;
        state.themes.forEach(function (t) { if (t.state === '轮动窗口') winCnt++; else if (t.consecNeg > 0) adjCnt++; });

        var head = el('div', 'rot-head');
        var sub = '自选题材 · 点行看节奏' + (state.themes.length ? ' · 轮动窗口 ' + winCnt + ' / 调整中 ' + adjCnt : '');
        head.innerHTML = '<div class="rot-title">题材轮动矩阵 <span class="rot-count">' + n + ' 追踪</span></div>' +
            '<div class="rot-sub">' + (state.updatedAt ? state.updatedAt + ' 更新 · ' : '') + sub + '</div>';
        root.appendChild(head);

        var modes = el('div', 'rot-modes');
        [['mine', '我的追踪'], ['radar', '全市场雷达']].forEach(function (x) {
            var b = el('div', 'rd-segb' + (state.mode === x[0] ? ' on' : ''), x[1]);
            b.onclick = function () {
                if (state.mode === x[0]) return;
                state.mode = x[0]; state.expanded = {};
                render(root);
                if (x[0] === 'radar' && R) R.ensureLoaded(false).then(function () { if (state.mode === 'radar') render(root); });
                else if (x[0] === 'mine' && (!state.themes.length || state.themes.length !== track().length)) window.__renderRotation(root, false);
            };
            modes.appendChild(b);
        });
        root.appendChild(modes);
        if (state.mode === 'radar') {
            if (R) R.render(root);
            else root.appendChild(el('div', 'rd-empty', '雷达模块未加载，检查热更新文件是否完整'));
            return;
        }

        renderTrackBar(root);

        var msg = el('div', 'rot-msg');
        root.appendChild(msg);
        if (state.loading) { msg.innerHTML = '<span class="tp-hint">' + (state.progress || '分析中…') + '</span>'; return; }
        if (state.error) { msg.innerHTML = '<span class="tp-hint err">' + state.error + '</span>'; return; }
        if (!state.themes.length) {
            if (mine) {
                msg.innerHTML = '<span class="tp-hint">还没有追踪任何题材。<br>点上方「＋ 添加题材」搜索，例如 <b>机器人</b>、<b>旅游</b>、<b>算力</b>，加入后这里只显示你自己盯的板块。</span>';
            } else { msg.innerHTML = '<span class="tp-hint">暂无题材数据</span>'; }
            return;
        }
        msg.style.display = 'none';

        var dayBar = el('div', 'rot-days');
        dayBar.appendChild(el('span', '', '矩阵天数'));
        [12, 20, 30].forEach(function (d) {
            var b = el('div', 'rot-dbtn' + (state.days === d ? ' on' : ''), d + '日');
            b.onclick = function () {
                state.days = d;
                state.themes.forEach(function (t) { t.lastD = t.bars.slice(-state.days); });
                render(root);
            };
            dayBar.appendChild(b);
        });
        dayBar.appendChild(el('b', '', state.themes.length + ' 个题材'));
        root.appendChild(dayBar);

        var scroll = el('div', 'rot-scroll');
        var table = el('table', 'rot-matrix');
        var dates = state.themes[0].lastD.map(function (b) { return b.date.slice(5); });
        var thead = '<tr><th class="rot-namecol">题材</th>';
        dates.forEach(function (d) { thead += '<th>' + d + '</th>'; });
        thead += '</tr>';
        var tbody = '';
        state.themes.forEach(function (t, idx) {
            tbody += '<tr data-idx="' + idx + '"><td class="rot-namecol"><span class="rot-dot ' + t.stateCls + '"></span>' +
                (!mine && t.tracked ? '✓' : '') + esc(t.name) +
                (t.todayCount ? '<i class="rd-zt">' + t.todayCount + '停</i>' : '') + '</td>';
            t.lastD.forEach(function (b) {
                tbody += '<td style="background:' + heatColor(b.pct) + '">' + (b.pct > 0 ? '+' : '') + b.pct.toFixed(1) + '</td>';
            });
            tbody += '</tr>';
        });
        table.innerHTML = '<thead>' + thead + '</thead><tbody>' + tbody + '</tbody>';
        scroll.appendChild(table);
        root.appendChild(scroll);
        /* 进页面直接停在最近一天，不用手动滑到右边 */
        setTimeout(function () { scroll.scrollLeft = scroll.scrollWidth; }, 30);

        var legend = el('div', 'rot-legend');
        legend.innerHTML = '<span class="rot-dot rot-s-up"></span>主升中 <span class="rot-dot rot-s-mid"></span>分歧 ' +
            '<span class="rot-dot rot-s-adj"></span>调整 <span class="rot-dot rot-s-window"></span>轮动窗口 ' +
            '<span class="rot-dot rot-s-back"></span>回流首日';
        root.appendChild(legend);

        var detail = el('div', 'rot-detail');
        detail.id = 'rotDetail';
        root.appendChild(detail);

        var rows = table.querySelectorAll('tbody tr');
        for (var i = 0; i < rows.length; i++) {
            (function (tr) {
                tr.onclick = function () {
                    var idx = +tr.getAttribute('data-idx'), t = state.themes[idx];
                    if (state.expanded[t.code]) { state.expanded[t.code] = false; detail.innerHTML = ''; tr.classList.remove('on'); }
                    else {
                        state.expanded = {}; state.expanded[t.code] = true;
                        for (var j = 0; j < rows.length; j++) rows[j].classList.remove('on');
                        tr.classList.add('on');
                        renderDetail(detail, t, root);
                    }
                };
            })(rows[i]);
        }
        if (state.themes.length) {
            state.expanded[state.themes[0].code] = true;
            rows[0].classList.add('on');
            renderDetail(detail, state.themes[0], root);
        }
    }

    /* 追踪名单条 + 搜索添加面板 */
    function renderTrackBar(root) {
        var bar = el('div', 'rot-track');
        var list = track();
        if (list.length) {
            var chips = el('div', 'rot-chips');
            list.forEach(function (x) {
                var chip = el('span', 'rot-tchip');
                chip.innerHTML = '<b>' + x.name + '</b><i class="rot-tchip-x">×</i>';
                chip.querySelector('.rot-tchip-x').onclick = function (ev) {
                    ev.stopPropagation();
                    removeTrack(x.code, x.name).then(function (ok) {
                        if (!ok) return;
                        state.themes = state.themes.filter(function (t) { return t.code !== x.code; });
                        state.expanded = {};
                        render(root);
                    });
                };
                chips.appendChild(chip);
            });
            bar.appendChild(chips);
        }
        var addBtn = el('div', 'rot-add' + (state.picker ? ' on' : ''), state.picker ? '收起添加' : '＋ 添加题材');
        addBtn.onclick = function () {
            state.picker = !state.picker;
            if (state.picker && !state.boards.length && !state.boardsLoading) {
                loadBoards(false).then(function () { render(root); });
            }
            render(root);
        };
        bar.appendChild(addBtn);
        root.appendChild(bar);
        if (state.picker) {
            renderPicker(root);
            /* 面板打开即自动拉一次清单（失败不循环重试，交由「重试」按钮） */
            if (!state.boards.length && !state.boardsLoading && !state.boardsTried) {
                state.boardsTried = true;
                loadBoards(false).then(function () { render(root); });
            }
        }
    }

    function renderPicker(root) {
        var box = el('div', 'rot-picker');
        var tip = el('div', 'rot-pk-tip');
        tip.innerHTML = hasThs()
            ? '同花顺官方板块清单：概念 390+ / 行业 320+，输入关键词后点「追踪」'
            : '未配置数据源Key，当前用东财清单兜底（可在「我的」页填Key启用同花顺官方源）';
        box.appendChild(tip);

        var inp = el('input', 'rot-pk-inp');
        inp.type = 'text'; inp.placeholder = '搜索题材名，如 机器人 / 旅游 / 算力 / 军工'; inp.value = state.query;
        box.appendChild(inp);
        var res = el('div', 'rot-pk-res');
        box.appendChild(res);
        root.appendChild(box);

        function paint() {
            res.innerHTML = '';
            if (state.boardsLoading || (!state.boards.length && !state.boardsErr)) { res.innerHTML = '<div class="rot-pk-none">加载板块清单…</div>'; return; }
            if (state.boardsErr) {
                var e = el('div', 'rot-pk-none', state.boardsErr + ' <span class="rot-pk-retry">重试</span>');
                e.querySelector('.rot-pk-retry').onclick = function () { loadBoards(true).then(function () { paint(); }); };
                res.appendChild(e); return;
            }
            var kw = state.query.trim();
            var hits = state.boards.filter(function (b) { return !kw || b.name.indexOf(kw) >= 0; });
            hits.sort(function (a, b) {
                var ai = a.name.indexOf(kw), bi = b.name.indexOf(kw);
                if (kw && ai !== bi) return ai - bi;
                return a.name.localeCompare(b.name);
            });
            hits = hits.slice(0, 40);
            if (!hits.length) { res.innerHTML = '<div class="rot-pk-none">无匹配板块，换个关键词试试</div>'; return; }
            hits.forEach(function (b) {
                var item = el('div', 'rot-pk-item');
                var done = inTrack(b.code);
                item.innerHTML = '<span><b>' + b.name + '</b><i class="rot-pk-kind ' + b.kind + '">' +
                    (b.kind === 'industry' ? '行业' : '概念') + '</i><i class="rot-pk-code">' + b.code + '</i></span>';
                var btn = el('span', 'rot-pk-add' + (done ? ' done' : ''), done ? '已追踪' : '追踪');
                btn.onclick = function () {
                    if (done) return;
                    if (addTrack(b)) {
                        btn.textContent = '已追踪'; btn.classList.add('done');
                        state.themes = []; state.expanded = {};
                        window.__renderRotation(root, true);
                    }
                };
                item.appendChild(btn);
                res.appendChild(item);
            });
        }
        var timer = null;
        inp.oninput = function () {
            state.query = inp.value;
            clearTimeout(timer);
            timer = setTimeout(paint, 200);
        };
        paint();
        setTimeout(function () { try { inp.focus(); } catch (e) {} }, 50);
    }

    /* 概念/行业指数K线：直接内嵌在节奏卡下方，不再点按钮开浮层 */
    function embedIndexKline(host, t) {
        if (!window.__embedKline) { host.innerHTML = '<div class="tp-hint err">K线模块未加载</div>'; return; }
        host.innerHTML = '<div class="rot-kload">K线加载中…</div>';
        var opts = { kind: t.kind };
        if (t.src === 'ths') opts.thscode = t.code; else opts.bk = t.code;
        var jobs = [];
        if (!opts.bk) {
            jobs.push(T.loadConceptMeta().then(function (m) {
                opts.bk = (m && m.rev && m.rev[t.name]) || '';
            }).catch(function () {}));
        }
        var THS = window.__YZ_THS__;
        if (!opts.thscode && THS && THS.has()) {
            jobs.push(THS.boards(false).then(function (list) {
                var hit = null;
                list.forEach(function (b) { if (b.name === t.name) hit = b; });
                if (!hit) list.forEach(function (b) { if (!hit && (b.name.indexOf(t.name) >= 0 || t.name.indexOf(b.name) >= 0)) hit = b; });
                if (hit) opts.thscode = hit.code;
            }).catch(function () {}));
        }
        Promise.all(jobs).then(function () {
            if (!document.body.contains(host)) return;
            if (!opts.thscode && !opts.bk) {
                host.innerHTML = '<div class="tp-hint err">该题材没有可用的指数代码，画不出K线</div>';
                return;
            }
            window.__embedKline(host, t.code, t.name, opts);
        });
    }

    function renderDetail(detail, t, root) {
        detail.innerHTML = '';
        var card = el('div', 'rot-card');
        var back = t.state === '回流首日';
        var yang = t.todayPct > 0, ztUp = t.todayCount > t.yestCount, netPos = t.todayNet > 0;
        var volOk = t.volRatio != null && t.volRatio >= 1.1;
        var rsOk = t.rs != null && t.rs > 0;
        function chip(ok, txt) { return '<span class="rot-chip ' + (ok ? 'ok' : 'no') + '">' + (ok ? '✓' : '✗') + ' ' + txt + '</span>'; }
        card.innerHTML =
            '<div class="rot-card-h"><b>' + esc(t.name) + '</b><span class="rot-badge ' + t.stateCls + '">' + t.state + '</span>' +
            '<span class="rot-pin' + (t.tracked ? ' on' : '') + '">' + (t.tracked ? '✓已追踪' : '＋加入追踪') + '</span></div>' +
            '<div class="rot-card-r">今日 <span class="' + T.signClass(t.todayPct) + '">' + T.fmtPct(t.todayPct) + '</span>' +
            ' · 连调 <b>' + t.consecNeg + '</b> 天 · 主升间隔均值 <b>' + t.avgInterval.toFixed(1) + '</b> 天 · 轮动阈值 <b>' + t.threshold + '</b> 天</div>' +
            '<div class="rot-card-r rot-rs">相对强弱 <b class="' + T.signClass(t.rs || 0) + '">' + (t.rs != null ? T.fmtPct(t.rs) : '—') + '</b>' +
            '（减概念中位数 ' + (t.medPct != null ? T.fmtPct(t.medPct) : '—') + '） · 量能 <b>' + (t.volRatio != null ? t.volRatio.toFixed(2) + '×' : '—') + '</b> / 20日均量</div>' +
            '<div class="rot-card-r">涨停 今 <b>' + t.todayCount + '</b> 家 / 昨 ' + t.yestCount + ' 家 · 龙虎榜净额 <span class="' + T.signClass(t.todayNet) + '">' + T.fmtMoney(t.todayNet) + '</span></div>' +
            ((back || t.state === '轮动窗口') ? '<div class="rot-card-r rot-confirm">回流确认：' + chip(yang, '阳线') + chip(volOk, '放量') + chip(ztUp, '涨停回升') + chip(netPos, '净额转正') + (t.rs != null ? chip(rsOk, '跑赢中位数') : '') + '</div>' : '') +
            '<div class="rot-note">' + explain(t) + '</div>' +
            (t.official
                ? '<div class="rot-src-note">板块K线、涨停/龙虎归属、量能均来自同花顺官方（' + t.code + '）：涨停池与龙虎榜标的反查所属概念/行业后统计，不再是概念名字符串匹配。</div>'
                : (t.src === 'ths'
                    ? '<div class="rot-src-note">板块K线来自同花顺官方（' + t.code + '）；题材反查未就绪时涨停/龙虎暂按东财概念名匹配，可为 0，以K线节奏为准。</div>'
                    : ''));
        card.querySelector('.rot-pin').onclick = function () {
            if (t.tracked) {
                removeTrack(t.code, t.name).then(function (ok) {
                    if (!ok) return;
                    t.tracked = false;
                    if (state.mode === 'mine') {
                        state.themes = state.themes.filter(function (x) { return x.code !== t.code; });
                        state.expanded = {};
                        render(root);
                    } else { renderDetail(detail, t, root); }
                });
            } else {
                if (addTrack({ code: t.code, name: t.name, kind: t.kind, src: t.src })) { t.tracked = true; renderDetail(detail, t, root); }
            }
        };
        detail.appendChild(card);

        var khost = el('div', 'rot-kembed');
        detail.appendChild(khost);
        embedIndexKline(khost, t);

        /* 今日涨停梯队：同花顺反查真实归属，点行看 K 线 / 「+池」
           排在板块K线之后；默认只展示前 6 只，可展开全部（展开后限高滚动），不让长梯队把K线挤到很后面 */
        var LAD_PREVIEW = 6;
        if (t.ladder && t.ladder.length) {
            var lad = el('div', 'rot-ladder');
            lad.appendChild(el('div', 'rot-lad-t', '今日涨停梯队（同花顺反查 · ' + t.ladder.length + ' 只）'));
            var ladList = el('div', 'rot-lad-list collapsed');
            t.ladder.forEach(function (s) {
                var row = el('div', 'rot-lad-row');
                var reason = String(s.reason || '').trim();
                row.innerHTML = '<b>' + esc(s.name || s.code) + '</b>' +
                    '<span class="lb">' + (s.boards || 1) + '板</span>' +
                    '<span class="tm">' + esc(s.time || '—') + '</span>' +
                    '<span class="sl">' + (s.seal ? (s.seal >= 1e8 ? (s.seal / 1e8).toFixed(2) + '亿' : (s.seal / 1e4).toFixed(0) + '万') : '—') + '</span>' +
                    '<span class="rs">' + esc(reason || '—') + '</span>';
                var pool = el('span', 'rot-lad-pool', '＋池');
                pool.onclick = function (ev) {
                    ev.stopPropagation();
                    var P = window.__YZ_POOL__;
                    if (P && P.add) P.add(s.code, s.name || s.code);
                    else T.toast('股票池模块未加载');
                };
                row.appendChild(pool);
                row.onclick = function () {
                    if (window.__showKline) window.__showKline(s.code, s.name || s.code);
                };
                ladList.appendChild(row);
            });
            lad.appendChild(ladList);
            if (t.ladder.length > LAD_PREVIEW) {
                var more = el('div', 'rot-lad-more', '展开全部 ' + t.ladder.length + ' 只 ▾');
                more.onclick = function () {
                    var open = !ladList.classList.contains('open');
                    ladList.classList.toggle('open', open);
                    ladList.classList.toggle('collapsed', !open);
                    more.textContent = open ? '收起（只看前 ' + LAD_PREVIEW + ' 只）▴' : '展开全部 ' + t.ladder.length + ' 只 ▾';
                };
                lad.appendChild(more);
            }
            detail.appendChild(lad);
        }

        var tl = el('div', 'rot-timeline');
        tl.innerHTML = '<div class="rot-tl-title">近10日复盘（领涨股来自本地涨停快照，无快照日记 —）</div>';
        t.bars.slice(-10).forEach(function (b) {
            var leader = conceptLeader(t.snaps[b.date], t.name, t.stockMap);
            var row = el('div', 'rot-tl-row');
            var w = Math.min(100, Math.abs(b.pct) * 18);
            row.innerHTML = '<span class="rot-tl-d">' + b.date.slice(5) + '</span>' +
                '<span class="rot-tl-bar"><i class="' + (b.pct >= 0 ? 'up' : 'down') + '" style="width:' + w + '%"></i></span>' +
                '<span class="rot-tl-p ' + T.signClass(b.pct) + '">' + T.fmtPct(b.pct) + '</span>' +
                '<span class="rot-tl-l">' + (leader || '—') + '</span>';
            tl.appendChild(row);
        });
        detail.appendChild(tl);
    }

    function explain(t) {
        if (t.state === '普涨跟涨') return '今日涨幅≥2% 但跑输概念涨幅中位数，更像全市场普涨带着涨，不是资金单独主攻；结合量能与涨停梯队再判断。';
        if (t.state === '主升中') return '今日大涨≥2% 且跑赢概念中位数，资金正在主攻，注意是否高潮次日分歧。';
        if (t.state === '回流首日') return '调整后今日收阳；阳线、放量、涨停回升、净额转正与跑赢中位数等确认越齐，越像资金回流起点，缩量阳线需防假回流。';
        if (t.state === '轮动窗口') return '连调天数已达自身主升间隔的八成，按历史节奏接近轮动回流窗口，重点盯回流信号。';
        if (t.state === '分歧') return '今日小幅收红但未达主升强度，多空分歧，观察方向选择。';
        return '调整第' + t.consecNeg + '天，距轮动阈值还差 ' + Math.max(0, t.threshold - t.consecNeg) + ' 天，未到窗口先观望。';
    }

    window.__renderRotation = function (container, force) {
        if (!container) return;
        render(container);
        if (state.mode === 'radar') { if (R) R.ensureLoaded(false).then(function () { render(container); }); return; }
        if (state.loading) return;
        if (force || !state.themes.length) {
            if (state.mode === 'mine' && !track().length) { state.picker = true; render(container); return; }
            state.loading = true; render(container);
            load(force, function () { render(container); }).then(function () { render(container); }, function () { render(container); });
        }
    };
})();
