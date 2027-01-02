const test=require('node:test'),A=require('node:assert');
const {Table,best,cmp,newDeck,shuffle}=require('../rooms/kitchenRules.js');
const B=s=>best(s.split(' '));
function seeded(s){return n=>{s=(s*1103515245+12345)&0x7fffffff;return Math.floor(s/0x80000000*n)}}
// deck that deals the given hole cards in seat order (from left of dealer) then the board
function stack(holes,board){const d=[];holes.forEach((h,i)=>d.push(h[0]));holes.forEach(h=>d.push(h[1]));
 const used=new Set([...d,...board]),rest=newDeck().filter(c=>!used.has(c));
 const seq=[...d,rest.pop(),board[0],board[1],board[2],rest.pop(),board[3],rest.pop(),board[4]];return [...rest,...seq.reverse()]}
test('hand ranking',()=>{
 const order=['2s 3h 5d 7c 9s Jh Kd','2s 2h 5d 7c 9s Jh Kd','2s 2h 5d 5c 9s Jh Kd','2s 2h 2d 5c 9s Jh Kd','As 2h 3d 4c 5s Jh Kd','2s 3h 4d 5c 6s Jh Kd','2s 4s 6s 8s Ts Jh Kd','2s 2h 2d 5c 5s Jh Kd','2s 2h 2d 2c 5s Jh Kd','As 2s 3s 4s 5s Jh Kd','Ts Js Qs Ks As 2h 3d'];
 for(let i=1;i<order.length;i++)A.ok(cmp(B(order[i]).score,B(order[i-1]).score)>0,order[i]);
 A.equal(B(order[10]).name,'A royal flush');
 A.equal(cmp(B('As Ah Kd Kc Qs Qh 2d').score,B('Ad Ac Ks Kh Qd 3h 2c').score),0);});
test('heads-up: dealer posts small blind and acts first, then last',()=>{
 const t=new Table({players:[{chips:500},{chips:500}],rnd:seeded(1)});t.startHand();
 A.equal(t.dealer,0);A.equal(t.p[0].bet,10);A.equal(t.turn,0);t.act('call');A.equal(t.turn,1);A.ok(t.legal().canRaise);t.act('check');A.equal(t.turn,1)});
test('side pots: short stack only wins what it covered',()=>{
 // dealer 0. left of dealer = 1,2,0
 const t=new Table({players:[{chips:1000},{chips:100},{chips:300}],deckFn:()=>stack([['As','Ah'],['Ks','Kh'],['Qs','Qh']],['2c','3d','7h','8c','Jd'])});
 t.startHand();t.act('raise',1000);t.act('call');const ev=t.act('call');
 A.deepEqual(t.p.map(q=>q.chips),[700,300,400]);
 A.equal(ev.find(e=>e.t==='refund').amt,700);A.equal(ev.filter(e=>e.t==='board').length,3);A.equal(ev.filter(e=>e.t==='win').length,2);
 A.ok(ev.findIndex(e=>e.t==='reveal')<ev.findIndex(e=>e.t==='board'))});
test('split pot, odd chip goes left of the dealer',()=>{
 const t=new Table({players:[{chips:500},{chips:500},{chips:500}],sb:5,bb:15,deckFn:()=>stack([['2s','3h'],['2h','3s'],['4s','5d']],['As','Ks','Qd','Jd','Td'])});
 t.startHand();t.act('fold');t.act('raise',30);t.act('call');for(let i=0;i<6;i++)t.act('check');A.deepEqual(t.p.map(q=>q.chips),[500,500,500]);
 const u=new Table({players:[{chips:500},{chips:500},{chips:500}],sb:5,bb:10,deckFn:()=>stack([['2s','3h'],['2h','3s'],['4s','5d']],['As','Ks','Qd','Jd','Td'])});
 u.startHand();u.act('call');u.act('raise',25);u.act('call');u.act('fold');for(let i=0;i<6;i++)u.act('check');A.deepEqual(u.p.map(q=>q.chips),[490,505,505]);});
test('odd chip',()=>{const t=new Table({players:[{chips:500},{chips:500},{chips:500}],sb:5,bb:11,deckFn:()=>stack([['2s','3h'],['2h','3s'],['4s','5d']],['As','Ks','Qd','Jd','Td'])});
 t.startHand();t.act('call');t.act('call');t.act('check');t.act('check');t.act('raise',20);t.act('fold');t.act('call');for(let i=0;i<4;i++)t.act('check');
 A.deepEqual(t.p.map(q=>q.chips),[489,506,505])});
test('short all-in does not reopen raising',()=>{
 const t=new Table({players:[{chips:1000},{chips:1000},{chips:150}],rnd:seeded(3)});t.startHand();
 t.act('raise',100);t.act('call');t.act('raise',150);A.equal(t.turn,0);A.equal(t.legal().canRaise,false);A.equal(t.legal().owe,50);t.act('call');A.equal(t.legal().canRaise,false)});
test('blind bigger than stack runs out with no silly question',()=>{
 const t=new Table({players:[{chips:500},{chips:5}],rnd:seeded(5)});const ev=t.startHand();A.ok(ev.some(e=>e.t==='end'));A.equal(t.p[0].chips+t.p[1].chips,505)});
test('big blind gets the option',()=>{const t=new Table({players:[{chips:500},{chips:500},{chips:500}],rnd:seeded(5)});t.startHand();t.act('call');t.act('call');A.equal(t.turn,2);A.ok(t.legal().canRaise&&t.legal().canCheck)});
test('20,000 random hands: chips never appear or vanish, every hand ends',()=>{
 const r=seeded(99);let hands=0;
 while(hands<20000){const n=2+r(3),players=Array.from({length:n},()=>({chips:1+r(1500)})),sum=players.reduce((s,q)=>s+q.chips,0);const t=new Table({players,rnd:r});
  for(let h=0;h<40&&t.alive.length>1;h++){hands++;t.startHand();let g=0;
   while(t.phase==='bet'){A.ok(++g<400);const L=t.legal(),q=t.p[L.seat];A.ok(!q.folded&&q.chips>0);A.ok(L.owe>0||L.canRaise||t.live.length>1);
    const k=r(10);if(L.canRaise&&k<3)t.act('raise',k===0?L.max:L.min+r(L.max-L.min+1));else if(L.canCheck)t.act('check');else t.act(k<5?'fold':'call');
    A.equal(t.p.reduce((s,q)=>s+q.chips+q.total,0),sum);}
   A.equal(t.p.reduce((s,q)=>s+q.chips,0),sum);A.ok(t.p.every(q=>q.chips>=0&&Number.isInteger(q.chips)))}}});
