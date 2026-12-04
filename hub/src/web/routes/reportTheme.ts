/**
 * The one look of every HAQI report: the markdown share page uses it, and a full HTML page links it from
 * /share/r/_kit/report.css and /share/r/_kit/report.js. A page is a white document card on a grey ground, with a
 * table of contents beside it once it has three sections. Every block takes a note; the reader copies the
 * notes and the picked decisions back to the agent in one go.
 */

export const REPORT_KIT_CSS_PATH = '/share/r/_kit/report.css'
export const REPORT_KIT_JS_PATH = '/share/r/_kit/report.js'

// Keep this CSS ASCII: the bundler writes other characters of a String.raw template as \u escapes, which CSS reads wrong.
export const REPORT_CSS = String.raw`
:root{color-scheme:light dark;
--bg:#f2f2f4;--card:#fff;--fg:#111114;--fg2:#3c3c43;--muted:#68686f;--line:#e4e4e9;--line2:#ececf0;
--soft:#f7f7f9;--soft2:#efeff3;--hover:#f7f7fa;--code:#f2f2f4;
--hint-bg:#fff8e1;--hint-fg:#5b4a14;--note:#fff1b8;--mark:#fff6d6;--accent:#ffd166;
--ok-bg:#cdebd8;--ok-fg:#0b5a2f;--warn-bg:#fdecc8;--warn-fg:#8a5a00;--bad-bg:#fde2e4;--bad-fg:#b4232c;--info-bg:#e3ecff;--info-fg:#1f4fbf;
--pri-bg:#111114;--pri-fg:#fff;--shadow:0 1px 3px rgba(20,20,40,.04),0 10px 30px rgba(20,20,40,.06)}
@media (prefers-color-scheme:dark){:root{
--bg:#0e0e10;--card:#1a1a1d;--fg:#f2f2f4;--fg2:#d1d1d6;--muted:#9a9aa2;--line:#2c2c31;--line2:#2a2a2f;
--soft:#222226;--soft2:#2a2a2f;--hover:#212125;--code:#26262b;
--hint-bg:#2d2614;--hint-fg:#f3dc9b;--note:#3a3216;--mark:#2b2614;--accent:#c9a23f;
--ok-bg:#163a26;--ok-fg:#8fe0b0;--warn-bg:#3a2c10;--warn-fg:#f4c46a;--bad-bg:#3d1a1d;--bad-fg:#ff9aa1;--info-bg:#18264a;--info-fg:#9cb8ff;
--pri-bg:#f2f2f4;--pri-fg:#111114;--shadow:0 1px 3px rgba(0,0,0,.3)}}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.7 -apple-system,BlinkMacSystemFont,"SF Pro Text",Inter,"PingFang SC","Noto Sans CJK SC",sans-serif;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration-color:var(--muted);text-underline-offset:2px}
.layout{max-width:900px;margin:0 auto;padding:40px 24px 120px}
.layout.has-toc{max-width:1240px;display:grid;grid-template-columns:220px minmax(0,1fr);gap:32px}
nav.toc{position:sticky;top:24px;align-self:start;font-size:13px;max-height:calc(100vh - 48px);overflow:auto}
nav.toc a{display:block;color:var(--muted);text-decoration:none;padding:4px 10px;border-radius:8px}
nav.toc a:hover{background:var(--soft2);color:var(--fg)}
nav.toc .cnt{float:right;background:var(--accent);color:#111114;border-radius:999px;padding:0 6px;font-size:11px}
.doc{background:var(--card);border-radius:24px;box-shadow:var(--shadow);padding:40px 48px;min-width:0}
h1{font-weight:500;font-size:32px;line-height:1.3;letter-spacing:-.02em;margin:0 0 8px}
h2{font-weight:500;font-size:22px;letter-spacing:-.01em;margin:48px 0 8px;padding-top:8px;border-top:1px solid var(--line2)}
h3{font-weight:600;font-size:16px;margin:28px 0 6px}
h4,h5,h6{font-weight:600;font-size:14px;margin:20px 0 4px;color:var(--fg2)}
p{margin:8px 0}ul,ol{margin:8px 0;padding-left:22px}li{margin:3px 0}
hr{border:0;border-top:1px solid var(--line2);margin:32px 0}
strong,b{font-weight:600}
code{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--code);border-radius:5px;padding:1px 5px}
pre{background:var(--soft);border-radius:12px;padding:14px 16px;overflow:auto;font-size:12.5px;line-height:1.55}
pre code{background:none;padding:0;font-size:inherit}
.tw{overflow-x:auto;margin:12px -40px 12px 0;padding-right:40px}
table{width:100%;border-collapse:collapse;font-size:13.5px}
th{text-align:left;font-weight:500;font-size:12px;color:var(--muted);padding:6px 10px 6px 0;white-space:nowrap}
td{border-top:1px solid var(--line);padding:7px 10px 7px 0;vertical-align:top}
blockquote,.hint{background:var(--hint-bg);color:var(--hint-fg);border-radius:12px;padding:10px 14px;font-size:13.5px;margin:8px 0 16px}
blockquote p{margin:4px 0}
img{max-width:100%}
figure{margin:16px 0}
figure img,.doc>p>img{display:block;max-width:100%;border-radius:16px;box-shadow:0 10px 30px rgba(20,20,40,.10)}
figure.shot{max-width:340px;margin:16px auto}figure.shot img{width:100%;border-radius:28px}
figure.dia{padding:8px;background:var(--soft);border-radius:16px}figure.dia img,figure.dia svg{width:100%;height:auto;display:block;box-shadow:none;border-radius:8px}
figcaption{margin-top:6px;color:var(--muted);font-size:13px;text-align:center}
.inline-media video{display:block;width:100%;max-height:80vh;border-radius:16px;background:#000}
.inline-media audio{width:100%}
input[type=checkbox]{pointer-events:none}
.meta{display:flex;flex-wrap:wrap;gap:8px;align-items:center;color:var(--muted);font-size:13px;margin:0 0 20px}
.pill{display:inline-block;border-radius:999px;padding:1px 10px;font-size:12px;background:var(--soft2);color:var(--fg2)}
.pill.ok{background:var(--ok-bg);color:var(--ok-fg)}.pill.warn{background:var(--warn-bg);color:var(--warn-fg)}
.pill.bad{background:var(--bad-bg);color:var(--bad-fg)}.pill.info{background:var(--info-bg);color:var(--info-fg)}
.muted{color:var(--muted);font-size:12px}
/* assets that the text does not use */
.asset-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.asset-card{margin:0;background:var(--soft);border-radius:16px;overflow:hidden}
.asset-card figcaption{padding:10px 12px;font-size:12px;text-align:left}
.asset-card img{border-radius:0;box-shadow:none;width:100%}
.asset-title{font-weight:600;color:var(--fg)}
.asset-preview{display:flex;align-items:center;justify-content:center;min-height:160px;text-decoration:none;color:inherit}
.asset-preview-media{padding:8px}.asset-preview-media video,.asset-preview-media audio{width:100%;max-height:240px}
.asset-ext{font-size:28px;font-weight:700;letter-spacing:1px;color:var(--muted)}
.asset-actions{display:flex;gap:12px;margin-top:8px}
/* decisions */
.dec{background:var(--soft);border-radius:16px;padding:14px 16px;margin:12px 0}
.dq{display:flex;gap:10px;align-items:flex-start}
.dq .no{flex:none;width:24px;height:24px;border-radius:50%;background:var(--pri-bg);color:var(--pri-fg);display:grid;place-items:center;font-size:12px;margin-top:2px}
.opts{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 8px 34px}
.seg{font:inherit;font-size:13px;color:var(--fg);border:0;border-radius:999px;min-height:36px;padding:6px 14px;background:var(--card);box-shadow:0 0 0 1px var(--line);cursor:pointer}
.seg.rec{box-shadow:0 0 0 1px #6fbf8f}.seg.on{background:var(--pri-bg);color:var(--pri-fg);box-shadow:none}
.dnote{margin-left:34px;width:calc(100% - 34px);font:inherit;font-size:13px;color:var(--fg);border:0;border-radius:10px;padding:8px 10px;background:var(--card);box-shadow:0 0 0 1px var(--line)}
/* notes */
.blk{position:relative;border-radius:6px;transition:background .15s}
.blk:hover{background:var(--hover)}
.blk.has-c{background:var(--mark);box-shadow:-4px 0 0 var(--accent)}
tr.blk.has-c td:first-child{box-shadow:inset 4px 0 0 var(--accent)}
.cbtn{position:absolute;right:-36px;top:2px;width:28px;height:28px;border-radius:50%;border:0;background:var(--pri-bg);color:var(--pri-fg);font-size:14px;cursor:pointer;opacity:0;transition:opacity .15s;display:grid;place-items:center;z-index:2}
.blk:hover>.cbtn,.cbtn:focus{opacity:1}
td.cbtd{width:0;padding:0;border:0;position:relative}
tr.blk .cbtn{right:-34px}
@media (hover:none){.cbtn{opacity:.45;right:-30px;width:24px;height:24px;font-size:12px}}
.notes{margin:4px 0 8px;display:flex;flex-direction:column;gap:4px}
.note{font-size:13px;background:var(--note);border-radius:10px;padding:6px 10px;cursor:pointer}
.note q{color:var(--muted);quotes:none}.note q::before{content:"\300C"}.note q::after{content:"\300D";margin-right:4px}
tr.nrow td{border-top:0;padding:0 0 6px}
#selbtn{position:absolute;z-index:20;display:none;background:var(--pri-bg);color:var(--pri-fg);border:0;border-radius:999px;padding:6px 12px;font:inherit;font-size:13px;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.18)}
#mask{position:fixed;inset:0;background:rgba(17,17,20,.28);display:none;z-index:30}
#composer{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(520px,calc(100vw - 32px));background:var(--card);border-radius:20px;padding:20px;z-index:31;display:none;box-shadow:0 20px 60px rgba(0,0,0,.25)}
#composer .lbl{font-size:12px;color:var(--muted)}
#composer .qt{font-size:13px;background:var(--soft);border-radius:10px;padding:8px 10px;margin:8px 0;max-height:120px;overflow:auto}
#composer textarea{width:100%;min-height:110px;font:inherit;font-size:14px;color:var(--fg);border:0;border-radius:12px;padding:10px 12px;background:var(--soft2);resize:vertical}
#composer .row{display:flex;gap:8px;justify-content:flex-end;margin-top:12px}
#drawer{position:fixed;top:0;right:0;bottom:0;width:min(420px,100vw);background:var(--card);box-shadow:-10px 0 40px rgba(0,0,0,.12);transform:translateX(100%);transition:transform .25s;z-index:25;display:flex;flex-direction:column}
#drawer.on{transform:none}
#drawer header{display:flex;align-items:center;padding:16px 20px;border-bottom:1px solid var(--line2);font-weight:500}
#drawer header .x{margin-left:auto}
#dlist{overflow:auto;padding:12px 20px 80px;font-size:13.5px}
#dlist .it{padding:10px 0;border-bottom:1px solid var(--line2);cursor:pointer}#dlist .it .w{font-size:12px;color:var(--muted)}
#dlist h4{margin:16px 0 4px;font-size:12px;color:var(--muted);font-weight:500}
.bar{position:fixed;left:0;right:0;bottom:0;z-index:22;background:color-mix(in srgb,var(--card) 88%,transparent);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);box-shadow:0 -1px 0 var(--line);display:none}
.bar.on{display:block}
.bar .in{max-width:1240px;margin:0 auto;padding:12px 24px;display:flex;align-items:center;gap:10px}
.bar .st{flex:1;font-size:14px;color:var(--fg2);min-width:0}.bar .st b{color:var(--fg)}
.btn{font:inherit;font-size:14px;font-weight:500;border:0;border-radius:999px;min-height:44px;padding:0 18px;cursor:pointer;white-space:nowrap}
.btn.pri{background:var(--pri-bg);color:var(--pri-fg)}.btn.sec{background:var(--soft2);color:var(--fg)}.btn.dan{background:transparent;color:var(--bad-fg)}
.btn:active{transform:scale(.96)}
.toast{position:fixed;left:50%;bottom:84px;transform:translate(-50%,8px);background:var(--pri-bg);color:var(--pri-fg);font-size:13px;border-radius:10px;padding:8px 14px;opacity:0;transition:opacity .2s,transform .2s;pointer-events:none;z-index:40}
.toast.on{opacity:1;transform:translate(-50%,0)}
@media (max-width:900px){.layout,.layout.has-toc{display:block;padding:16px 12px 120px}nav.toc{display:none}
.doc{padding:24px 20px 24px 16px;margin-right:24px;border-radius:20px}h1{font-size:26px}.bar .in{flex-wrap:wrap}.bar .st{flex-basis:100%}}
@media print{body{background:#fff}.doc{box-shadow:none;padding:0}nav.toc,.bar,.cbtn,#selbtn{display:none!important}}
`

/**
 * The note layer. Each paragraph, heading, list item, table row, figure and decision becomes a block that takes
 * a note (the + at its right, or a text selection). Notes and picks stay in this browser; "复制给 Claude" puts
 * all of them on the clipboard as one message. In a sandboxed page storage throws, so the notes last until reload.
 */
export const REPORT_JS = String.raw`(function(){
var doc=document.querySelector('.doc');if(!doc)return;
var KEY='haqi-report-notes:'+location.pathname;
var S={comments:[],decs:{},dnotes:{}};
try{var o=JSON.parse(localStorage.getItem(KEY)||'{}');if(o&&typeof o==='object'){S.comments=o.comments||[];S.decs=o.decs||{};S.dnotes=o.dnotes||{}}}catch(e){}
function persist(){try{localStorage.setItem(KEY,JSON.stringify(S))}catch(e){}}
function save(){persist();render()}
function $(s){return document.querySelector(s)}function $$(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function mk(tag,attrs,html){var el=document.createElement(tag);for(var k in attrs)el.setAttribute(k,attrs[k]);if(html)el.innerHTML=html;return el}
function toast(t){var el=$('#toast');el.textContent=t;el.classList.add('on');clearTimeout(el._t);el._t=setTimeout(function(){el.classList.remove('on')},1800)}

// chrome: selection button, composer, drawer, bar, toast
document.body.appendChild(mk('button',{id:'selbtn',type:'button'},'批注所选'));
document.body.appendChild(mk('div',{id:'mask'}));
document.body.appendChild(mk('div',{id:'composer',role:'dialog','aria-label':'写批注'},'<div class="lbl" id="c-where"></div><div class="qt" id="c-quote"></div><textarea id="c-text" placeholder="写下意见、问题或要改成什么（⌘/Ctrl + Enter 保存）"></textarea><div class="row"><button class="btn dan" id="c-del" type="button">删除</button><span style="flex:1"></span><button class="btn sec" id="c-cancel" type="button">取消</button><button class="btn pri" id="c-save" type="button">保存</button></div>'));
document.body.appendChild(mk('aside',{id:'drawer'},'<header>全部批注与选择<button class="btn sec x" id="dx" type="button">关闭</button></header><div id="dlist"></div>'));
document.body.appendChild(mk('div',{'class':'bar'},'<div class="in"><div class="st" id="st"></div><button class="btn sec" id="open" type="button">查看全部</button><button class="btn dan" id="clear" type="button">清空</button><button class="btn pri" id="copy" type="button">复制给 Claude</button><button class="btn pri" id="send" type="button" style="display:none">发回会话</button></div>'));
document.body.appendChild(mk('div',{'class':'toast',id:'toast'}));

// table of contents from the h2s, once there are three
var h2s=$$('h2',doc);
h2s.forEach(function(h,i){if(!h.id)h.id='s'+(i+1)});
var toc=document.querySelector('nav.toc');
if(!toc&&h2s.length>=3&&doc.parentElement.classList.contains('layout')){
  toc=mk('nav',{'class':'toc'});
  h2s.forEach(function(h){var a=mk('a',{href:'#'+h.id});a.textContent=h.textContent;toc.appendChild(a)});
  doc.parentElement.insertBefore(toc,doc);doc.parentElement.classList.add('has-toc');
}

// tall screenshots (phones) show narrow; wide ones use the full width
$$('img',doc).forEach(function(img){
  function fit(){var f=img.closest('figure');if(f&&img.naturalHeight>img.naturalWidth*1.4)f.classList.add('shot')}
  if(img.complete)fit();else img.addEventListener('load',fit);
});
// tables scroll on a phone
$$('table',doc).forEach(function(t){if(!t.parentElement.classList.contains('tw')){var w=mk('div',{'class':'tw'});t.parentNode.insertBefore(w,t);w.appendChild(t)}});
// local time
$$('time[data-local]').forEach(function(t){var d=new Date(t.getAttribute('datetime'));if(!isNaN(d))t.textContent=d.toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})});

// blocks
function plain(el){var c=el.cloneNode(true);$$('.cbtn,.notes',c).forEach(function(x){x.remove()});return c.textContent.trim()}
function sectionOf(el){var n=el;while(n&&n.parentElement&&n.parentElement!==doc)n=n.parentElement;var p=n;while(p&&p.tagName!=='H2')p=p.previousElementSibling;return p}
var n=0;
$$('h2,h3,h4,p,li,tbody tr,figure,pre,blockquote,.dec',doc).forEach(function(el){
  if(el.closest('.blk')&&!el.matches('li,tbody tr'))return; // a paragraph in a list item belongs to the item
  if(el.matches('li')&&el.querySelector('li'))return;
  if(el.matches('p')&&!el.textContent.trim()&&!el.querySelector('img'))return;
  n++;el.classList.add('blk');el.dataset.cid='b'+n;
  var sec=sectionOf(el),st=sec?plain(sec):'';
  var txt=(el.matches('tbody tr')?(el.cells[0]?el.cells[0].textContent:''):(el.dataset.dec||el.textContent)).trim().replace(/\s+/g,' ').slice(0,24);
  el.dataset.label=(st&&el!==sec?st+' · ':'')+txt;
  var b=mk('button',{'class':'cbtn',type:'button',title:'批注这里'});b.textContent='+';
  b.addEventListener('click',function(e){e.stopPropagation();openComposer(el.dataset.cid,'')});
  if(el.tagName==='TR'){var td=mk('td',{'class':'cbtd'});td.appendChild(b);el.appendChild(td)}else el.appendChild(b);
});

// selection note
var selbtn=$('#selbtn'),selCtx=null;
function onSel(){
  var s=window.getSelection(),t=s&&s.toString().trim();
  if(!t||!s.rangeCount){selbtn.style.display='none';return}
  var node=s.anchorNode&&(s.anchorNode.nodeType===1?s.anchorNode:s.anchorNode.parentElement);
  var blk=node&&node.closest('.doc .blk[data-cid]');if(!blk){selbtn.style.display='none';return}
  var r=s.getRangeAt(0).getBoundingClientRect();
  selCtx={cid:blk.dataset.cid,quote:t.slice(0,300)};
  selbtn.style.left=(window.scrollX+r.left+r.width/2-50)+'px';selbtn.style.top=(window.scrollY+r.bottom+8)+'px';selbtn.style.display='block';
}
document.addEventListener('mouseup',function(){setTimeout(onSel,0)});
document.addEventListener('touchend',function(){setTimeout(onSel,250)});
selbtn.addEventListener('mousedown',function(e){e.preventDefault()});
selbtn.addEventListener('click',function(){if(selCtx)openComposer(selCtx.cid,selCtx.quote);selbtn.style.display='none';window.getSelection().removeAllRanges()});

// composer
var editing=null;
function byCid(cid){return document.querySelector('[data-cid="'+cid+'"]')}
function openComposer(cid,quote,existing){
  var el=byCid(cid);editing={cid:cid,quote:quote,id:existing?existing.id:null};
  $('#c-where').textContent=el?el.dataset.label:'';
  $('#c-quote').style.display=quote?'block':'none';$('#c-quote').textContent=quote?'「'+quote+'」':'';
  $('#c-text').value=existing?existing.text:'';
  $('#c-del').style.display=existing?'inline-block':'none';
  $('#mask').style.display='block';$('#composer').style.display='block';setTimeout(function(){$('#c-text').focus()},30);
}
function closeComposer(){$('#mask').style.display='none';$('#composer').style.display='none';editing=null}
$('#mask').onclick=closeComposer;$('#c-cancel').onclick=closeComposer;
$('#c-save').onclick=function(){
  var t=$('#c-text').value.trim();if(!t){toast('先写点什么');return}
  if(editing.id){S.comments.forEach(function(c){if(c.id===editing.id)c.text=t})}
  else{var el=byCid(editing.cid);S.comments.push({id:Date.now().toString(36)+Math.random().toString(36).slice(2,6),cid:editing.cid,label:el?el.dataset.label:'',quote:editing.quote,text:t,ts:Date.now()})}
  closeComposer();save();toast('已保存批注');
};
$('#c-del').onclick=function(){var id=editing.id;S.comments=S.comments.filter(function(c){return c.id!==id});closeComposer();save();toast('已删除')};
document.addEventListener('keydown',function(e){if(e.key==='Escape')closeComposer();if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&editing)$('#c-save').click()});

// decisions
var decs=$$('.dec',doc);
decs.forEach(function(d){
  var k=d.dataset.dec;
  $$('.seg',d).forEach(function(b){b.addEventListener('click',function(e){e.stopPropagation();if(S.decs[k]===b.dataset.opt)delete S.decs[k];else S.decs[k]=b.dataset.opt;save()})});
  var inp=d.querySelector('.dnote');if(!inp)return;
  if(S.dnotes[k])inp.value=S.dnotes[k];
  inp.addEventListener('input',function(){if(inp.value.trim())S.dnotes[k]=inp.value;else delete S.dnotes[k];persist()});
  inp.addEventListener('change',save);
});

function order(cid){return +String(cid).slice(1)}
function sorted(){return S.comments.slice().sort(function(a,b){return order(a.cid)-order(b.cid)||a.ts-b.ts})}
function render(){
  $$('.notes,.nrow').forEach(function(x){x.remove()});$$('.has-c').forEach(function(x){x.classList.remove('has-c')});
  var by={};S.comments.forEach(function(c){(by[c.cid]=by[c.cid]||[]).push(c)});
  Object.keys(by).forEach(function(cid){
    var el=byCid(cid);if(!el)return;el.classList.add('has-c');
    var box=mk('div',{'class':'notes'});
    by[cid].forEach(function(c){var x=mk('div',{'class':'note'},(c.quote?'<q>'+esc(c.quote)+'</q>':'')+esc(c.text));x.onclick=function(e){e.stopPropagation();openComposer(cid,c.quote,c)};box.appendChild(x)});
    if(el.tagName==='TR'){var tr=mk('tr',{'class':'nrow'}),td=mk('td');td.colSpan=el.children.length;td.appendChild(box);tr.appendChild(td);el.after(tr)}
    else if(el.tagName==='LI'||el.classList.contains('dec'))el.appendChild(box);
    else el.after(box);
  });
  $$('.dec',doc).forEach(function(d){$$('.seg',d).forEach(function(b){b.classList.toggle('on',S.decs[d.dataset.dec]===b.dataset.opt)})});
  if(toc)$$('a',toc).forEach(function(a){
    var h=document.getElementById(a.getAttribute('href').slice(1)),k=0;
    S.comments.forEach(function(c){var el=byCid(c.cid);if(el&&(el===h||sectionOf(el)===h))k++});
    var cnt=a.querySelector('.cnt');if(k){if(!cnt){cnt=mk('span',{'class':'cnt'});a.appendChild(cnt)}cnt.textContent=k}else if(cnt)cnt.remove();
  });
  var nD=Object.keys(S.decs).length;
  $('#st').innerHTML='批注 <b>'+S.comments.length+'</b> 条'+(decs.length?' · 待决已选 <b>'+nD+'</b>/'+decs.length:'');
  $('.bar').classList.toggle('on',S.comments.length>0||decs.length>0);
  renderDrawer();
}
function renderDrawer(){
  var h='',cs=sorted();
  if(cs.length)h+='<h4>批注</h4>'+cs.map(function(c){return '<div class="it" data-go="'+c.cid+'"><div class="w">'+esc(c.label)+'</div>'+(c.quote?'<div class="w">「'+esc(c.quote)+'」</div>':'')+'<div>'+esc(c.text)+'</div></div>'}).join('');
  var ds=decs.filter(function(d){return S.decs[d.dataset.dec]||S.dnotes[d.dataset.dec]});
  if(ds.length)h+='<h4>待决问题</h4>'+ds.map(function(d){var k=d.dataset.dec;return '<div class="it" data-go="'+d.dataset.cid+'">'+esc(k)+'：<b>'+esc(S.decs[k]||'未选')+'</b>'+(S.dnotes[k]?'<div>'+esc(S.dnotes[k])+'</div>':'')+'</div>'}).join('');
  var L=$('#dlist');L.innerHTML=h||'<p class="muted">还没有批注。把鼠标移到任何一段、一行上，点右侧的「+」；或者选中一段文字，点「批注所选」。</p>';
  $$('[data-go]',L).forEach(function(it){it.onclick=function(){var el=byCid(it.dataset.go);if(el){$('#drawer').classList.remove('on');el.scrollIntoView({block:'center'})}}});
}
$('#open').onclick=function(){$('#drawer').classList.add('on')};$('#dx').onclick=function(){$('#drawer').classList.remove('on')};
function exportText(){
  var h1=document.querySelector('h1'),cs=sorted(),lines=['《'+(h1?h1.textContent.trim():document.title)+'》批注',location.href,''];
  lines.push('一、批注（'+cs.length+' 条）');
  cs.forEach(function(c,i){lines.push((i+1)+'. 【'+c.label+'】'+(c.quote?'引文「'+c.quote+'」：':'')+c.text)});
  if(!cs.length)lines.push('（无）');
  if(decs.length){lines.push('','二、待决问题');decs.forEach(function(d,i){var k=d.dataset.dec;lines.push((i+1)+'. '+k+'：'+(S.decs[k]||'未选')+(S.dnotes[k]?'（'+S.dnotes[k]+'）':''))})}
  return lines.join('\n');
}
$('#copy').onclick=function(){
  var t=exportText();
  function fallback(){var ta=mk('textarea');ta.style.cssText='position:fixed;left:-9999px;top:0';ta.value=t;document.body.appendChild(ta);ta.select();try{document.execCommand('copy')}catch(e){}ta.remove()}
  if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).catch(fallback);else fallback();
  toast('已复制，粘贴发给 Claude 即可');
};
// Send to the session. Only the signed-in owner can: the page borrows the HAQI web login kept in this
// browser (same site). Anyone else, and a sandboxed page, keeps "复制给 Claude".
var TOKEN=(location.pathname.match(/^\/share\/r\/([A-Za-z0-9_-]{16,})$/)||[])[1];
function keysWith(prefix){var out=[];try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf(prefix)===0)out.push(localStorage.getItem(k))}}catch(e){}return out}
function cachedJwt(){var found=null;keysWith('hapi_auth_cache::').forEach(function(raw){try{var t=JSON.parse(raw).token,p=JSON.parse(atob(t.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));if(p.exp*1000>Date.now()+60000)found=t}catch(e){}});return found}
function freshJwt(){var keys=keysWith('hapi_access_token::');if(!keys.length)return Promise.reject(new Error('没有登录 HAQI'));
  return fetch('/api/auth',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({accessToken:keys[0]})}).then(function(r){if(!r.ok)throw new Error('登录失效');return r.json()}).then(function(j){return j.token})}
function postNotes(jwt,text){return fetch('/api/report-shares/'+encodeURIComponent(TOKEN)+'/notes',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt},body:JSON.stringify({text:text})})}
var canSend=!!TOKEN&&(!!cachedJwt()||keysWith('hapi_access_token::').length>0);
if(canSend){$('#send').style.display='';$('#copy').className='btn sec'}
$('#send').onclick=function(){
  if(!S.comments.length&&!Object.keys(S.decs).length&&!Object.keys(S.dnotes).length){toast('还没有批注或选择');return}
  var btn=$('#send'),text=exportText();btn.disabled=true;btn.textContent='发送中…';
  var first=cachedJwt();
  (first?postNotes(first,text).then(function(r){return r.status===401?freshJwt().then(function(j){return postNotes(j,text)}):r}):freshJwt().then(function(j){return postNotes(j,text)}))
  .then(function(r){if(r.ok)return;return r.json().catch(function(){return{}}).then(function(e){throw new Error(e.error||('HTTP '+r.status))})})
  .then(function(){S.sentAt=Date.now();persist();toast('已发回会话')})
  .catch(function(e){$('#copy').click();toast('没发出去（'+e.message+'），已复制，请粘贴给会话')})
  .then(function(){btn.disabled=false;btn.textContent='发回会话'});
};
$('#clear').onclick=function(){if(confirm('清空本页所有批注和选择？')){S={comments:[],decs:{},dnotes:{}};$$('.dnote').forEach(function(i){i.value=''});save();toast('已清空')}};
render();
})();`
