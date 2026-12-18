window.TX91Game = Object.freeze({
  maps: ['亚海悬城','源工重镇','隐世修所','霓虹町','极地寒港','微风岛屿','裂变峡谷','深海明珠','莲华古城','日落之城','幽邃地窟','盐海矿镇','天枢云阙'],
  modes: ['极速模式','普通模式','竞技模式'],
  today: function () { var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
});
