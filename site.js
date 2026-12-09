/* Shared by every page: evidence levels, settings (theme and accessibility), reveal-on-scroll, review marks. */
window.LEV={
  documented:{n:'Written on the drawings',d:'I found the dimension written on a HABS sheet',v:'--doc'},
  inferred:{n:'Inferred from an adjacent documented space',d:'Written for a neighboring space (the hall), not this room. I carried it over.',v:'--inf'},
  scaled:{n:'Scaled from the drawings',d:'Not written. I measured it off the drawing and want it checked',v:'--sca'},
  assumed:{n:'Assumed',d:'The drawings don\'t show it. I made a judgment call',v:'--ass'}
};
(()=>{
  const root=document.documentElement,$=id=>document.getElementById(id);
  const store={
    get(k){try{return localStorage.getItem(k)}catch(e){return null}},
    set(k,v){try{v==null?localStorage.removeItem(k):localStorage.setItem(k,v)}catch(e){}}
  };
  window.store=store;
  window.calm=()=>root.dataset.motion==='reduce'||matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  window.srcs=e=>[{sheet:e.sheet,url:e.sheet_url},...(e.more_sheets||[])].sort((a,b)=>a.sheet-b.sheet);

  let rev={};try{rev=JSON.parse(store.get('ford-parlor-review')||'{}')}catch(e){}
  window.review={
    get:id=>rev[id],
    label:id=>rev[id]==='ok'?'Confirmed':rev[id]==='flag'?'Flagged':'Awaiting review',
    toggle(id,v){rev[id]=rev[id]===v?undefined:v;store.set('ford-parlor-review',JSON.stringify(rev))}
  };

  $('bTheme').addEventListener('click',()=>{
    root.dataset.theme=root.dataset.theme==='dark'?'light':'dark';store.set('ford-theme',root.dataset.theme);
  });

  const dlg=$('a11y');
  $('bA11y').addEventListener('click',()=>dlg.showModal());
  dlg.addEventListener('click',ev=>{   /* only a click outside the box closes it, not one on its padding */
    const r=dlg.getBoundingClientRect();
    if(ev.target===dlg&&(ev.clientX<r.left||ev.clientX>r.right||ev.clientY<r.top||ev.clientY>r.bottom))dlg.close();
  });
  dlg.querySelectorAll('input[data-pref]').forEach(box=>{
    const key=box.dataset.pref,val=box.value;
    box.checked=root.dataset[key]===val;
    box.addEventListener('change',()=>{
      if(box.checked)root.dataset[key]=val;else delete root.dataset[key];
      store.set('ford-'+key,box.checked?val:'off');
      dispatchEvent(new Event('resize'));dispatchEvent(new Event('prefs'));
    });
  });

  const seen=new IntersectionObserver(list=>list.forEach(x=>{
    if(!x.isIntersecting)return;
    x.target.classList.add('in');seen.unobserve(x.target);x.target.dispatchEvent(new Event('reveal'));
  }),{threshold:.12});
  window.revealWatch=el=>seen.observe(el);
  document.querySelectorAll('.reveal').forEach(window.revealWatch);

  /* count a number up from zero; screen readers get the final value from the markup */
  window.countUp=(el,to)=>{
    if(window.calm()||!to){el.textContent=to;return}
    const t0=performance.now();
    const step=now=>{const k=Math.max(0,Math.min(1,(now-t0)/900));el.textContent=Math.round(to*(1-Math.pow(1-k,3)));if(k<1)requestAnimationFrame(step)};
    requestAnimationFrame(step);
  };
})();
