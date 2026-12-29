/* ============================================================
   游资动向 · 应用外壳（底部四模块导航 + 我的）
   模块：龙虎榜（原五页签降为二级）/ 题材（四视图）/ 股票池 / 我的
   与 mobile.js 的 list/biz/stock 状态机共存：
   - 龙虎榜/题材 复用 #title + #content
   - 股票池/我的 用独立全屏容器，隐藏 #title/#content
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    var LS_SET = 'yz_settings';
    /* 当前运行的网页资源版本（与 web-version.json 同步；热更新后即为新值） */
    var WEB_VERSION = '1.19.0';

    var state = { module: 'lhb', lastLhbFs: 1, booted: false };

    function settings() { return (T && T.readJSON(LS_SET, null)) || { defaultModule: 'lhb' }; }
    function saveSettings(s) { if (T) T.writeJSON(LS_SET, s); }
    function el(tag, cls, html) { var d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }

    /* ---------- 底部导航 ---------- */
    var NAV = [
        ['lhb', '龙虎榜', '榜'],
        ['topic', '题材', '题'],
        ['pool', '股票池', '池'],
        ['mine', '我的', '我']
    ];

    function buildNav() {
        if (document.getElementById('mNav')) return;
        var nav = el('div', '', '');
        nav.id = 'mNav';
        NAV.forEach(function (n) {
            var item = el('div', 'mnav-item' + (state.module === n[0] ? ' on' : ''));
            item.setAttribute('data-mod', n[0]);
            item.innerHTML = '<span class="mnav-ico">' + n[2] + '</span><span class="mnav-lbl">' + n[1] + '</span>';
            item.onclick = function () { setModule(n[0]); };
            nav.appendChild(item);
        });
        document.body.appendChild(nav);
    }

    function buildContainers() {
        if (!document.getElementById('modPool')) {
            var p = el('div', 'yz-mod'); p.id = 'modPool'; p.style.display = 'none';
            document.body.appendChild(p);
        }
        if (!document.getElementById('modMine')) {
            var m = el('div', 'yz-mod'); m.id = 'modMine'; m.style.display = 'none';
            document.body.appendChild(m);
        }
    }

    function markNav() {
        var items = document.querySelectorAll('#mNav .mnav-item');
        for (var i = 0; i < items.length; i++) {
            items[i].classList.toggle('on', items[i].getAttribute('data-mod') === state.module);
        }
    }

    function hideFloatBtns() {
        var b = document.getElementById('mBack'); if (b) b.style.display = 'none';
        var k = document.getElementById('mKline'); if (k) k.style.display = 'none';
    }


    /* ---------- 错误可见化（防止点了没反应又看不到原因） ---------- */
    function showErr(msg, tag) {
        try {
            var bar = document.getElementById('yzErrBar');
            if (!bar) {
                bar = document.createElement('div');
                bar.id = 'yzErrBar';
                bar.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:99999;background:#3a0f0f;' +
                    'color:#ffd0d0;font-size:11.5px;line-height:1.5;padding:8px 10px;border-bottom:1px solid #7a2020;';
                bar.innerHTML = '<b style="color:#ff8a80">页面出错（请截图发我）</b>' +
                    '<div id="yzErrMsg" style="margin-top:3px;word-break:break-all;max-height:76px;overflow:auto"></div>' +
                    '<div style="margin-top:4px"><span id="yzErrClose" style="display:inline-block;padding:3px 10px;border:1px solid #7a2020;border-radius:9px;color:#ffb74d">关闭</span></div>';
                document.body.appendChild(bar);
                document.getElementById('yzErrClose').onclick = function () { bar.style.display = 'none'; };
            }
            bar.style.display = '';
            var m = document.getElementById('yzErrMsg');
            if (m) m.textContent = (tag ? '[' + tag + '] ' : '') + msg;
        } catch (e) { }
    }
    window.__YZ_SHOW_ERR__ = showErr;
    function isNet(msg) {
        return /Failed to fetch|NetworkError|Load failed|network|aborted|timeout|请求失败|fetch|JSONP/i.test(String(msg || ''));
    }
    var errCount = 0;
    window.addEventListener('error', function (e) {
        var t = e && e.target;
        if (t && t.tagName && /SCRIPT|LINK/.test(t.tagName)) {
            var u = String(t.src || t.href || '');
            /* 远端 JSONP / 行情接口失败不算页面错误，只有本地资源加载失败才提示 */
            if (/^https?:/i.test(u) || isNet(u)) return;
            showErr('资源加载失败：' + u.split('/').pop(), 'load');
            return;
        }
        if (isNet(e && e.message)) return;
        if (++errCount > 3) return;
        showErr((e && e.message ? e.message : '脚本错误') + ' @' + ((e && e.filename ? e.filename.split('/').pop() : '') || '') + ':' + (e && e.lineno || ''), 'error');
    }, true);
    window.addEventListener('unhandledrejection', function (e) {
        var r = e && e.reason;
        var msg = r && r.message ? r.message : String(r);
        if (isNet(msg)) return;
        if (++errCount > 3) return;
        showErr(msg, 'promise');
    });

    /* 顶部页签/日期栏按模块显隐：#mHead 由 mobile.js 异步重排，可能晚于 setModule 出现 */
    function applyHeader(m) {
        var r2 = document.querySelector('#mHead .m-r2');
        var r3 = document.querySelector('#mHead .m-r3');
        var px6 = document.getElementById('px6');
        if (px6) px6.style.display = 'none';
        if (m === 'lhb') {
            if (r2) r2.style.display = '';
            if (r3) r3.style.display = '';
        } else if (m === 'topic') {
            if (r2) r2.style.display = 'none';
            /* 题材页三块都不读顶部日期：天梯自带数据日 + 30日柱切换，日期栏在题材页无用，隐藏 */
            if (r3) r3.style.display = 'none';
        }
        return !!(r2 || r3);
    }

    function setModule(m) {
        if (state.module === 'lhb' && m !== 'lhb' && window.fs >= 1 && window.fs <= 5) state.lastLhbFs = window.fs;
        state.module = m;
        window.__YZ_APP__.module = m;
        markNav();

        var title = document.getElementById('title');
        var content = document.getElementById('content');
        var pool = document.getElementById('modPool');
        var mine = document.getElementById('modMine');

        if (m === 'lhb' || m === 'topic') {
            if (title) title.style.display = '';
            if (content) content.style.display = '';
            if (pool) pool.style.display = 'none';
            if (mine) mine.style.display = 'none';
            applyHeader(m);
            if (m === 'lhb') {
                if (!(window.fs >= 1 && window.fs <= 5) && typeof window.getSource === 'function') {
                    try { window.getSource(state.lastLhbFs || 1); } catch (ex3) { showErr(ex3 && ex3.stack ? ex3.stack : String(ex3), 'lhb'); }
                }
            } else {
                if (window.fs !== 6 && typeof window.getSource === 'function') {
                    try { window.getSource(6); } catch (ex2) { showErr(ex2 && ex2.stack ? ex2.stack : String(ex2), 'topic'); }
                }
            }
        } else {
            if (title) title.style.display = 'none';
            if (content) content.style.display = 'none';
            hideFloatBtns();
            if (m === 'pool') {
                if (mine) mine.style.display = 'none';
                if (pool) {
                    pool.style.display = '';
                    try {
                        if (window.__renderPool) window.__renderPool(pool);
                        else showErr('股票池脚本没加载到（pool.js），请完全退出 App 后重开', 'pool');
                    } catch (ex) { showErr(ex && ex.stack ? ex.stack : String(ex), 'pool'); }
                }
            } else {
                if (pool) pool.style.display = 'none';
                if (mine) {
                    mine.style.display = '';
                    try { renderMine(mine); } catch (ex) { showErr(ex && ex.stack ? ex.stack : String(ex), 'mine'); }
                }
            }
        }
    }

    /* ---------- 我的 ---------- */
    function renderMine(root) {
        root.innerHTML = '';
        var scroll = el('div', 'mine-scroll');
        root.appendChild(scroll);

        scroll.appendChild(el('div', 'mine-head', '<div class="mine-title">我的</div><div class="mine-sub">数据备份 · 偏好设置 · 关于</div>'));

        /* 启动默认页 */
        var sec1 = el('div', 'mine-sec');
        sec1.appendChild(el('div', 'mine-sec-t', '启动默认页'));
        var cur = settings().defaultModule || 'lhb';
        var opts = [['lhb', '龙虎榜'], ['topic', '题材'], ['pool', '股票池']];
        var radios = el('div', 'mine-radios');
        opts.forEach(function (o) {
            var lab = el('label', 'mine-radio' + (cur === o[0] ? ' on' : ''));
            lab.innerHTML = '<input type="radio" name="defmod" value="' + o[0] + '"' + (cur === o[0] ? ' checked' : '') + '> ' + o[1];
            lab.querySelector('input').onchange = function () {
                var s = settings(); s.defaultModule = o[0]; saveSettings(s);
                var all = radios.querySelectorAll('.mine-radio');
                for (var i = 0; i < all.length; i++) all[i].classList.remove('on');
                lab.classList.add('on');
            };
            radios.appendChild(lab);
        });
        sec1.appendChild(radios);
        scroll.appendChild(sec1);

        /* 数据备份 */
        var sec2 = el('div', 'mine-sec');
        sec2.appendChild(el('div', 'mine-sec-t', '数据备份（股票池 / 快照 / 概念缓存 / 设置）'));
        var tools = el('div', 'mine-tools');
        var ex = el('div', 'mine-btn', '导出全部数据');
        ex.onclick = exportAll;
        var im = el('div', 'mine-btn', '导入数据');
        im.onclick = importAll;
        tools.appendChild(ex); tools.appendChild(im);
        sec2.appendChild(tools);
        var cl = el('div', 'mine-btn warn', '清空行情缓存（保留股票池与快照）');
        cl.onclick = function () {
            T.confirm('清空概念/人气/轮动/交易日历缓存？股票池与每日快照会保留。', '清空', '取消').then(function (ok) {
                if (!ok) return;
                var rm = [];
                for (var i = 0; i < localStorage.length; i++) {
                    var k = localStorage.key(i);
                    if (k && (/^yz_hot_/.test(k) || /^yz_rotk_/.test(k) || /^yz_rot_rank_/.test(k) || /^yz_pulse_/.test(k) || /^yz_radar_/.test(k) || k === 'yz_concept_meta_v2' || k === 'yz_stock_concept_v2' || k === 'yz_tradecal')) rm.push(k);
                }
                rm.forEach(function (k) { localStorage.removeItem(k); });
                T.toast('已清空 ' + rm.length + ' 项缓存');
            });
        };
        sec2.appendChild(cl);
        scroll.appendChild(sec2);

        /* 数据源 Key（同花顺官方金融数据API，只存本机） */
        var secK = el('div', 'mine-sec');
        secK.appendChild(el('div', 'mine-sec-t', '数据源（同花顺官方API）'));
        var kState = el('div', 'mine-key-state');
        var savedKey = String(T.readJSON('yz_ths_key', '') || '');
        kState.textContent = savedKey ? '已配置 Key（' + savedKey.slice(0, 9) + '… 共' + savedKey.length + '位），轮动使用同花顺官方板块数据' : '未配置：轮动回退东财接口';
        if (savedKey) kState.className = 'mine-key-state ok';
        secK.appendChild(kState);
        var kInp = el('input', 'mine-key-inp');
        kInp.type = 'password'; kInp.placeholder = '粘贴 API Key（sk-fuyao-…），仅保存在本机';
        kInp.value = savedKey;
        secK.appendChild(kInp);
        var kTools = el('div', 'mine-tools');
        var kSave = el('div', 'mine-btn', '保存并测试');
        kSave.onclick = function () {
            var v = kInp.value.trim();
            if (!v) { T.toast('请先粘贴 Key', 'err'); return; }
            T.writeJSON('yz_ths_key', v);
            kState.className = 'mine-key-state'; kState.textContent = '测试连接中…';
            fetch('https://fuyao.aicubes.cn/api/a-share-index/catalog/ths-index-list?tag=industry', {
                cache: 'no-store', credentials: 'omit', headers: { 'X-api-key': v }
            }).then(function (r) { return r.json(); }).then(function (j) {
                if (j && j.code === 0) {
                    var n = (j.data && j.data.item || []).length;
                    kState.className = 'mine-key-state ok';
                    kState.textContent = '连接成功：行业指数 ' + n + ' 个，轮动已切到同花顺官方源';
                    T.writeJSON('yz_ths_boards_v1', null);
                    T.toast('数据源已启用', 'ok');
                } else {
                    kState.className = 'mine-key-state err';
                    kState.textContent = '连接失败：' + ((j && j.message) || '未知错误');
                }
            }).catch(function () {
                kState.className = 'mine-key-state err'; kState.textContent = '连接失败：网络异常';
            });
        };
        var kClear = el('div', 'mine-btn', '清除Key');
        kClear.onclick = function () {
            T.confirm('清除本机保存的 API Key？清除后轮动回退东财接口。', '清除', '取消').then(function (ok) {
                if (!ok) return;
                T.writeJSON('yz_ths_key', ''); kInp.value = '';
                kState.className = 'mine-key-state'; kState.textContent = '未配置：轮动回退东财接口';
                T.toast('已清除');
            });
        };
        kTools.appendChild(kSave); kTools.appendChild(kClear);
        secK.appendChild(kTools);
        secK.appendChild(el('div', 'mine-ver-note', 'Key 只存在这台手机的本地存储里，不会上传、也不会写进安装包；导出备份时不包含 Key。'));
        scroll.appendChild(secK);

        /* 数据源自检：把每项接口的真实结果/错误显示出来，便于定位手机侧问题 */
        var secD = el('div', 'mine-sec');
        secD.appendChild(el('div', 'mine-sec-t', '数据源自检'));
        secD.appendChild(el('div', 'mine-ver-note', '逐项实测本机到各数据源的连通性，失败会显示真实原因（HTTP码/超时/被拦）。'));
        var dTools = el('div', 'mine-tools');
        var dRun = el('div', 'mine-btn', '开始自检');
        dTools.appendChild(dRun);
        secD.appendChild(dTools);
        var dBox = el('div', 'diag-box');
        dBox.style.display = 'none';
        secD.appendChild(dBox);
        scroll.appendChild(secD);

        function diagRow(name) {
            var r = el('div', 'diag-row');
            r.innerHTML = '<span class="diag-nm">' + name + '</span><span class="diag-st wait">…</span><span class="diag-ms">等待</span>';
            dBox.appendChild(r);
            return {
                ok: function (msg) { r.querySelector('.diag-st').className = 'diag-st ok'; r.querySelector('.diag-st').textContent = '正常'; r.querySelector('.diag-ms').textContent = msg; },
                bad: function (msg) { r.querySelector('.diag-st').className = 'diag-st bad'; r.querySelector('.diag-st').textContent = '失败'; r.querySelector('.diag-ms').textContent = msg; }
            };
        }
        function timed(promise, row, fmt) {
            var t0 = Date.now();
            return promise.then(function (d) {
                row.ok((Date.now() - t0) + 'ms · ' + fmt(d));
            }).catch(function (e) {
                row.bad((Date.now() - t0) + 'ms · ' + ((e && e.message) || String(e)));
            });
        }
        dRun.onclick = function () {
            dBox.innerHTML = ''; dBox.style.display = 'block';
            dRun.textContent = '自检中…';
            var THS = window.__YZ_THS__;
            var rMod = diagRow('网页模块');
            var need = { '__YZ_TOPIC__': '题材', '__YZ_THS__': '数据源', '__YZ_RADAR__': '题材雷达', '__renderPulse': '情绪温度计', '__renderLadder': '连板天梯', '__renderRotation': '轮动', '__renderHot': '人气', '__renderPool': '股票池', '__showKline': 'K线' };
            var miss = [];
            Object.keys(need).forEach(function (k) { if (!window[k]) miss.push(need[k]); });
            if (miss.length) rMod.bad('缺少：' + miss.join('/') + '（请完全退出App重开）');
            else rMod.ok('全部就位 · 网页版本 ' + WEB_VERSION);

            var rKey = diagRow('同花顺Key');
            if (THS && THS.has()) rKey.ok('已配置（' + THS.key().slice(0, 9) + '…）');
            else rKey.bad('未配置，官方数据全部不可用');

            var chain = Promise.resolve();
            function step(name, fn, fmt) {
                chain = chain.then(function () {
                    var row = diagRow(name);
                    return timed(fn(), row, fmt);
                });
            }
            if (THS && THS.has()) {
                step('官方热榜', function () { return THS.get('/api/a-share/special-data/hot-stock-list?period=day&limit=5', 15000, 0); },
                    function (d) { return ((d && d.item) || []).length + ' 条'; });
                step('官方连板统计', function () { return THS.get('/api/a-share/special-data/limit-up-statistics', 15000, 0); },
                    function (d) { return '涨停 ' + ((d && d.limit_up_stock_count) || 0) + ' 只 · 封板率 ' + (d && d.seal_rate != null ? Math.round(d.seal_rate * 100) + '%' : '—'); });
                step('官方涨停池', function () { return THS.get('/api/a-share/special-data/limit-up-pool?page=1&size=5', 15000, 0); },
                    function (d) { return ((d && d.pagination && d.pagination.total) || 0) + ' 只'; });
                step('官方炸板池', function () { return THS.get('/api/a-share/special-data/limit-break-pool?page=1&size=5', 15000, 0); },
                    function (d) { return ((d && d.pagination && d.pagination.total) || 0) + ' 只'; });
                step('官方跌停池', function () { return THS.get('/api/a-share/special-data/limit-down-pool?page=1&size=5', 15000, 0); },
                    function (d) { return ((d && d.pagination && d.pagination.total) || 0) + ' 只'; });
                step('官方异动监控', function () { return THS.get('/api/a-share/special-data/abnormal-monitor-list?state=current&page=1&size=30', 15000, 0); },
                    function (d) { return ((d && d.item) || []).length + ' 条'; });
                step('官方异动解读', function () { return THS.get('/api/a-share/special-data/anomaly-analysis-list', 15000, 0); },
                    function (d) { return ((d && d.item) || []).length + ' 条'; });
                step('官方个股日线', function () {
                    var end = Date.now();
                    return THS.get('/api/a-share/prices/historical?thscode=002101.SZ&interval=1d&adjust=forward&start=' + (end - 40 * 86400000) + '&end=' + end, 15000, 0);
                }, function (d) { return ((d && d.item) || []).length + ' 根'; });
                step('官方指数日线', function () {
                    var end = Date.now();
                    return THS.get('/api/a-share-index/prices/historical?thscode=885517.TI&interval=1d&start=' + (end - 40 * 86400000) + '&end=' + end, 15000, 0);
                }, function (d) { return ((d && d.item) || []).length + ' 根'; });
                if (window.__YZ_RADAR__) {
                    step('官方题材雷达', function () { return window.__YZ_RADAR__.diag(); },
                        function (r) { return (r || []).join(' · '); });
                }
            }
            step('官方连板天梯', function () {
                return THS.get('/api/a-share/special-data/limit-up-ladder', 20000);
            }, function (d) {
                var w = (d && d.window) || {};
                return ((w.date_list || []).length) + ' 个交易日 · 最新 ' + ((w.date_list || [])[0] || '—');
            });
            step('东财批量行情', function () {
                return T.jsonp('https://push2.eastmoney.com/api/qt/ulist.np/get?secids=0.002101&fields=f12,f14,f2,f3&fltt=2&invt=2', 12000);
            }, function (j) { var a = j && j.data && j.data.diff; return (a && a[0] ? a[0].f14 + ' ' + a[0].f2 : '无数据'); });
            step('东财K线', function () {
                return T.jsonp('https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=0.002101&klt=101&fqt=1&lmt=5&end=20500101&fields1=f1,f2&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61', 12000);
            }, function (j) { return ((j && j.data && j.data.klines) || []).length + ' 根'; });
            step('更新服务器', function () {
                return fetch('https://raw.githubusercontent.com/YDJAV/stock_youzi/main/web-version.json?t=' + Date.now(), { cache: 'no-store' })
                    .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
            }, function (j) { return '线上版本 ' + (j && j.version) + '（本机 ' + WEB_VERSION + '）'; });

            chain.then(function () { dRun.textContent = '重新自检'; T.toast('自检完成'); });
        };

        /* 版本信息（仅显示，更新仍为启动自动） */
        var secV = el('div', 'mine-sec');
        secV.appendChild(el('div', 'mine-sec-t', '版本信息'));
        var vrow = el('div', 'mine-ver');
        vrow.innerHTML = '<span>当前版本</span><b>' + WEB_VERSION + '</b>';
        var lrow = el('div', 'mine-ver');
        lrow.innerHTML = '<span>最新版本</span><b id="yzLatestVer">获取中…</b>';
        secV.appendChild(vrow); secV.appendChild(lrow);
        secV.appendChild(el('div', 'mine-ver-note', '启动时自动检查并更新到最新版，此处仅供核对。'));
        scroll.appendChild(secV);
        fetchLatestVer();

        /* 关于 */
        var sec3 = el('div', 'mine-sec');
        sec3.appendChild(el('div', 'mine-sec-t', '关于'));
        var poolN = window.__YZ_POOL__ ? Object.keys(window.__YZ_POOL__.data().stocks).length : 0;
        sec3.appendChild(el('div', 'mine-about',
            '复盘助手 · 网页资源 ' + WEB_VERSION + '<br>' +
            'bundle：com.kph.lhb.ios<br>' +
            '股票池在库：' + poolN + ' 只<br>' +
            '数据源：龙虎榜 applhb / 东方财富 push2 · push2his · datacenter · emappdata<br>' +
            '同花顺官方：情绪温度计 · 涨停/炸板/跌停三池 · 连板天梯 · 监管异动与异动解读 · 全市场题材雷达<br>' +
            '本工具仅供复盘研究，不构成投资建议。'));
        scroll.appendChild(sec3);
    }

    function collectAll() {
        var out = {};
        for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (k && k.indexOf('yz_') === 0 && k !== 'yz_ths_key') {
                try { out[k] = JSON.parse(localStorage.getItem(k)); } catch (e) { out[k] = localStorage.getItem(k); }
            }
        }
        return out;
    }

    function exportAll() {
        var payload = { app: 'youzi-ios', version: 2, exportedAt: new Date().toISOString(), data: collectAll() };
        var text = JSON.stringify(payload);
        var fname = 'youzi-backup-' + (T ? T.todayKey() : 'data') + '.json';
        try {
            if (navigator.share && window.File) {
                var f = new File([text], fname, { type: 'application/json' });
                if (navigator.canShare && navigator.canShare({ files: [f] })) {
                    navigator.share({ files: [f], title: '复盘助手数据备份' }).catch(function () { download(text, fname); });
                    return;
                }
            }
        } catch (e) {}
        download(text, fname);
    }

    function download(text, fname) {
        try {
            var blob = new Blob([text], { type: 'application/json' });
            var url = URL.createObjectURL(blob);
            var a = document.createElement('a');
            a.href = url; a.download = fname; a.style.display = 'none';
            document.body.appendChild(a); a.click();
            setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1500);
        } catch (e) { T.toast('导出失败：' + e.message, 'err'); }
    }

    function importAll() {
        var input = document.createElement('input');
        input.type = 'file'; input.accept = 'application/json,.json';
        input.onchange = function () {
            var f = input.files && input.files[0];
            if (!f) return;
            var fr = new FileReader();
            fr.onload = function () {
                try {
                    var obj = JSON.parse(fr.result);
                    if (!obj || obj.app !== 'youzi-ios') { T.toast('不是本应用导出的数据文件', 'err'); return; }
                    var data = obj.data || {};
                    /* 兼容旧版（version 1：stockMap + snaps） */
                    if (obj.version === 1) {
                        if (obj.stockMap) data['yz_stock_concept_v2'] = obj.stockMap;
                        if (obj.snaps) Object.keys(obj.snaps).forEach(function (k) { data[k] = obj.snaps[k]; });
                    }
                    var n = 0;
                    Object.keys(data).forEach(function (k) {
                        if (k.indexOf('yz_') === 0) { localStorage.setItem(k, JSON.stringify(data[k])); n++; }
                    });
                    T.toast('导入完成（' + n + ' 项），即将重载页面…');
                    setTimeout(function () { location.reload(); }, 800);
                } catch (e) { T.toast('导入失败：' + e.message, 'err'); }
            };
            fr.readAsText(f);
        };
        input.click();
    }

    /* ---------- 版本与手动更新 ---------- */
    var VERSION_URL = 'https://raw.githubusercontent.com/YDJAV/stock_youzi/main/web-version.json';
    function cmpVer(a, b) {
        var x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
        for (var i = 0; i < Math.max(x.length, y.length); i++) { var l = x[i] || 0, r = y[i] || 0; if (l !== r) return l > r ? 1 : -1; }
        return 0;
    }
    function fetchLatestVer() {
        fetch(VERSION_URL + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
            var v = j && j.version;
            var lx = document.getElementById('yzLatestVer');
            if (!lx) return;
            if (!v) { lx.textContent = '未知'; return; }
            lx.textContent = v + (cmpVer(v, WEB_VERSION) > 0 ? '（重启后自动更新）' : '');
        }).catch(function () { var e = document.getElementById('yzLatestVer'); if (e) e.textContent = '获取失败'; });
    }

    /* ---------- 启动 ---------- */
    function boot() {
        if (state.booted) return;
        if (!document.getElementById('content') || !document.getElementById('px1')) { setTimeout(boot, 120); return; }
        state.booted = true;
        buildContainers();
        buildNav();
        var px6 = document.getElementById('px6'); if (px6) px6.style.display = 'none';
        var def = settings().defaultModule || 'lhb';
        if (['lhb', 'topic', 'pool'].indexOf(def) < 0) def = 'lhb';
        setModule(def);
        /* 头部由 mobile.js 异步重排：#mHead 出现后立刻按当前模块校正，避免启动页露出龙虎榜标签 */
        var hdrTries = 0;
        (function fixHeader() {
            if (applyHeader(state.module) || hdrTries++ > 40) return;
            setTimeout(fixHeader, 100);
        })();
        /* 资源自检：热更新若只写入一部分，这里能立刻看出来而不是静默空白 */
        setTimeout(function () {
            var need = { '__YZ_TOPIC__': '题材', '__YZ_THS__': '数据源', '__YZ_RADAR__': '题材雷达', '__renderPulse': '情绪温度计', '__renderLadder': '连板天梯', '__renderRotation': '轮动', '__renderHot': '人气', '__renderPool': '股票池', '__showKline': 'K线' };
            var miss = [];
            Object.keys(need).forEach(function (k) { if (!window[k]) miss.push(need[k]); });
            if (miss.length && T && T.toast) T.toast('资源不完整（' + miss.join('/') + '），请完全退出App再打开以补全更新', 'err');
        }, 1200);
    }

    window.__YZ_APP__ = {
        module: 'lhb',
        setModule: setModule,
        getModule: function () { return state.module; }
    };

    if (document.readyState === 'complete' || document.readyState === 'interactive') setTimeout(boot, 150);
    else document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 150); }, false);
    window.addEventListener('load', function () { setTimeout(boot, 300); }, false);
})();