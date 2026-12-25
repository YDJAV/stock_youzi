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

    function setModule(m) {
        if (state.module === 'lhb' && m !== 'lhb' && window.fs >= 1 && window.fs <= 5) state.lastLhbFs = window.fs;
        state.module = m;
        window.__YZ_APP__.module = m;
        markNav();

        var title = document.getElementById('title');
        var content = document.getElementById('content');
        var pool = document.getElementById('modPool');
        var mine = document.getElementById('modMine');
        var r2 = document.querySelector('#mHead .m-r2');
        var r3 = document.querySelector('#mHead .m-r3');
        var px6 = document.getElementById('px6');
        if (px6) px6.style.display = 'none';

        if (m === 'lhb' || m === 'topic') {
            if (title) title.style.display = '';
            if (content) content.style.display = '';
            if (pool) pool.style.display = 'none';
            if (mine) mine.style.display = 'none';
            if (m === 'lhb') {
                if (r2) r2.style.display = '';
                if (r3) r3.style.display = '';
                if (!(window.fs >= 1 && window.fs <= 5) && typeof window.getSource === 'function') window.getSource(state.lastLhbFs || 1);
            } else {
                if (r2) r2.style.display = 'none';
                if (r3) r3.style.display = '';
                if (window.fs !== 6 && typeof window.getSource === 'function') window.getSource(6);
            }
        } else {
            if (title) title.style.display = 'none';
            if (content) content.style.display = 'none';
            hideFloatBtns();
            if (m === 'pool') {
                if (mine) mine.style.display = 'none';
                if (pool) { pool.style.display = ''; if (window.__renderPool) window.__renderPool(pool); }
            } else {
                if (pool) pool.style.display = 'none';
                if (mine) { mine.style.display = ''; renderMine(mine); }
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
                    if (k && (/^yz_hot_/.test(k) || /^yz_rotk_/.test(k) || /^yz_rot_rank_/.test(k) || k === 'yz_concept_meta_v2' || k === 'yz_stock_concept_v2' || k === 'yz_tradecal')) rm.push(k);
                }
                rm.forEach(function (k) { localStorage.removeItem(k); });
                T.toast('已清空 ' + rm.length + ' 项缓存');
            });
        };
        sec2.appendChild(cl);
        scroll.appendChild(sec2);

        /* 版本与更新（手动） */
        var secV = el('div', 'mine-sec');
        secV.appendChild(el('div', 'mine-sec-t', '版本与更新'));
        var native = window.__YZ_NATIVE__ || null;
        var curV = native ? native.local : '（浏览器预览）';
        var vrow = el('div', 'mine-ver');
        vrow.innerHTML = '<span>当前版本</span><b id="yzCurVer">' + curV + '</b>';
        var lrow = el('div', 'mine-ver');
        lrow.innerHTML = '<span>最新版本</span><b id="yzLatestVer">获取中…</b>';
        secV.appendChild(vrow); secV.appendChild(lrow);
        var upBtn = el('div', 'mine-btn primary', '检查并更新');
        upBtn.onclick = function () { doUpdate(upBtn); };
        secV.appendChild(upBtn);
        secV.appendChild(el('div', 'mine-ver-note', '已关闭启动自动更新：点「检查并更新」才会下载新版网页资源，完成后自动重载。'));
        scroll.appendChild(secV);
        fetchLatestVer(upBtn);

        /* 关于 */
        var sec3 = el('div', 'mine-sec');
        sec3.appendChild(el('div', 'mine-sec-t', '关于'));
        var poolN = window.__YZ_POOL__ ? Object.keys(window.__YZ_POOL__.data().stocks).length : 0;
        sec3.appendChild(el('div', 'mine-about',
            '游资动向 iOS · 网页资源 1.6.0<br>' +
            'bundle：com.kph.lhb.ios<br>' +
            '股票池在库：' + poolN + ' 只<br>' +
            '数据源：龙虎榜 applhb / 东方财富 push2 · push2his · datacenter · emappdata<br>' +
            '本工具仅供复盘研究，不构成投资建议。'));
        scroll.appendChild(sec3);
    }

    function collectAll() {
        var out = {};
        for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (k && k.indexOf('yz_') === 0) {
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
                    navigator.share({ files: [f], title: '游资动向数据备份' }).catch(function () { download(text, fname); });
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
    function fetchLatestVer(btn) {
        fetch(VERSION_URL + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
            var v = j && j.version;
            var lx = document.getElementById('yzLatestVer');
            if (lx) lx.textContent = v || '未知';
            var cur = (window.__YZ_NATIVE__ || {}).local || '';
            if (btn && v && cur && cmpVer(v, cur) > 0) { btn.textContent = '发现新版 ' + v + ' · 点击更新'; btn.classList.add('hasnew'); }
        }).catch(function () { var e = document.getElementById('yzLatestVer'); if (e) e.textContent = '获取失败'; });
    }
    function doUpdate(btn) {
        var mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.yzBridge;
        if (!mh) { T.toast('当前环境无原生桥：请安装新版 ipa 壳后使用手动更新', 'err'); return; }
        btn.textContent = '更新中…'; btn.classList.add('disabled');
        window.__yzNativeUpdateResult = function (res) {
            if (res && res.updated) { T.toast('已更新到 ' + res.local + '，重载中…', 'ok'); /* 原生随后自动重载 */ }
            else { T.toast('已是最新 ' + ((res && res.local) || '')); btn.textContent = '检查并更新'; btn.classList.remove('disabled'); fetchLatestVer(btn); }
        };
        mh.postMessage({ action: 'checkUpdate' });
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