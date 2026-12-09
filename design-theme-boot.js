/* v89 茶色デザインの入口。全ページの頭で読むが、?td=1 で開いたとき（茶色のページから進んだとき）と *-design.html のときだけ動く。
   普段の今のページ（?td=1 なし）では何もしない。 */
(function(){'use strict';var d=document,h=d.documentElement,design=/-design\.html$/i.test(location.pathname);
if(!design&&!/(?:^|&)td=1(?:&|$)/.test(location.search.slice(1)))return;
h.classList.add('td-theme');if(design)return;
// design-theme.js が読み終わる前に押されたリンクも、茶色のまま進ませる（押した瞬間に行き先を直す）
var MAP={'top.html':'top-design.html','category.html':'category-design.html','item.html':'item-design.html'};
d.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a||a.hasAttribute('data-keep'))return;
 var u=a.getAttribute('href'),m=u.match(/^([a-z0-9_-]+\.html)(\?[^#]*)?(#.*)?$/i);if(!m||/^index\.html$/i.test(m[1])||/-design\.html$/i.test(m[1]))return;
 if(MAP[m[1]]){a.setAttribute('href',MAP[m[1]]+(m[2]||'')+(m[3]||''));return;}
 var q=m[2]||'';if(!/[?&]td=1(?:&|$)/.test(q))a.setAttribute('href',m[1]+(q?q+'&td=1':'?td=1')+(m[3]||''));},true);
var v=((d.currentScript&&d.currentScript.src)||'').split('?v=')[1]||'';
function css(u){var l=d.createElement('link');l.rel='stylesheet';l.href=u;d.head.appendChild(l);}
css('design-theme.css?v='+v);css('https://fonts.googleapis.com/css2?family=Shippori+Mincho:wght@500;600&family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&display=swap');
var s=d.createElement('script');s.src='design-theme.js?v='+v;d.head.appendChild(s);})();
