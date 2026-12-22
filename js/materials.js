// The material table. Single source of truth for sim, renderer, UI, audio.
// p: phase  empty|solid|powder|liquid|gas|fire
// d: density (heavier sinks through lighter fluids). col/col2: 0-255 rgb, mixed per cell.
// e: emissive 0..3   a: opacity (1 opaque)   flow: 0..1 chance to move per tick (viscosity)
// flam: chance/tick to catch from a hot neighbour, ign: heat that ignites it, burn: ticks it burns, ash: what is left
// hi:[heat,key] turns into key at or above heat.  lo:[heat,key] turns into key at or below heat.
// h0: heat when placed (default ambient)  cond: 0..1 heat conduction  hard: 0..1 blast resistance
// life:[min,max] ticks before it becomes dieTo (default air)   keepHeat: holds h0 (a heat source)
// tag: free-form behaviours the sim implements by name
const M = [
{k:'air',n:'Air',c:'',p:'empty',d:1,col:[0,0,0],a:0,cond:.05},
// powders
{k:'sand',n:'Sand',c:'Earth',p:'powder',d:150,col:[226,190,120],col2:[206,164,92],hi:[215,'moltenglass'],desc:'Piles, pours, melts to glass.'},
{k:'dirt',n:'Dirt',c:'Earth',p:'powder',d:155,col:[112,78,50],col2:[92,62,40],flow:.8,tag:'soil',desc:'Grass grows on it. Wet it for mud.'},
{k:'gravel',n:'Gravel',c:'Earth',p:'powder',d:175,col:[136,132,128],col2:[104,102,102],flow:.7,hi:[245,'lava'],desc:'Heavy rubble.'},
{k:'clay',n:'Clay',c:'Earth',p:'powder',d:160,col:[176,112,84],col2:[160,98,74],flow:.3,hi:[170,'brick'],desc:'Fire it into brick.'},
{k:'snow',n:'Snow',c:'Water',p:'powder',d:40,col:[242,247,255],col2:[220,232,248],flow:.6,h0:35,hi:[66,'water'],hard:0,desc:'Melts in warmth.'},
{k:'ash',n:'Ash',c:'Earth',p:'powder',d:60,col:[92,90,92],col2:[70,68,70],flow:.6,tag:'fertile',desc:'What fire leaves. Plants love it.'},
{k:'salt',n:'Salt',c:'Chemistry',p:'powder',d:140,col:[240,236,232],col2:[222,218,220],desc:'Dissolves. Melts ice.'},
{k:'sulfur',n:'Sulfur',c:'Chemistry',p:'powder',d:142,col:[232,214,60],col2:[210,186,44],flam:.12,ign:120,burn:60,ash:'toxicgas',desc:'Burns to poison gas.'},
{k:'gunpowder',n:'Gunpowder',c:'Chemistry',p:'powder',d:145,col:[56,54,60],col2:[38,36,42],flam:.9,ign:110,burn:4,tag:'explosive',blast:4,desc:'One spark is enough.'},
{k:'coal',n:'Coal',c:'Earth',p:'powder',d:148,col:[34,32,36],col2:[50,46,50],flow:.7,flam:.02,ign:140,burn:900,ash:'ash',desc:'Burns long and hot.'},
{k:'thermite',n:'Thermite',c:'Chemistry',p:'powder',d:170,col:[150,72,58],col2:[118,104,104],flam:.4,ign:170,burn:80,burnHeat:255,ash:'molteniron',desc:'Burns through almost anything.'},
{k:'uranium',n:'Uranium',c:'Chemistry',p:'powder',d:230,col:[92,200,70],col2:[60,150,52],e:.5,flow:.7,tag:'radioactive',desc:'Heats itself. Pile up too much and pray.'},
{k:'sodium',n:'Sodium',c:'Chemistry',p:'powder',d:97,col:[206,206,214],col2:[182,184,196],desc:'Throw it in water.'},
{k:'fairydust',n:'Stardust',c:'Divine',p:'powder',d:30,col:[255,214,250],col2:[190,220,255],e:1.4,flow:.35,life:[900,2400],tag:'holy',desc:'Drifting blessing. Life springs where it lands.'},
{k:'seed',n:'Seeds',c:'Life',p:'powder',d:120,col:[188,150,84],col2:[150,112,58],flam:.1,ign:120,burn:30,tag:'seed',desc:'Needs soil. Water makes it a tree.'},
{k:'golddust',n:'Gold dust',c:'Earth',p:'powder',d:240,col:[255,202,62],col2:[230,170,40],hi:[210,'moltengold'],desc:'Heavy, shiny, adored.'},
// liquids
{k:'water',n:'Water',c:'Water',p:'liquid',d:100,col:[44,120,196],col2:[36,104,182],a:.32,cond:.5,hi:[96,'steam'],lo:[38,'ice'],desc:'Levels, floods, freezes, boils.'},
{k:'saltwater',n:'Brine',c:'Water',p:'liquid',d:104,col:[40,132,170],col2:[32,118,156],a:.36,cond:.6,hi:[99,'steam'],lo:[22,'ice'],tag:'conductive',desc:'Conducts lightning.'},
{k:'mud',n:'Mud',c:'Earth',p:'liquid',d:148,col:[86,58,38],col2:[74,50,32],flow:.12,hi:[100,'dirt'],desc:'Thick and slow. Dries out.'},
{k:'oil',n:'Oil',c:'Chemistry',p:'liquid',d:85,col:[46,34,26],col2:[34,26,22],a:.85,flow:.7,flam:.35,ign:120,burn:140,ash:'smoke',desc:'Floats on water. Burns there too.'},
{k:'lava',n:'Lava',c:'Fire',p:'liquid',d:200,col:[255,92,16],col2:[255,160,40],e:2.4,flow:.16,h0:240,cond:.3,lo:[150,'basalt'],tag:'hot',desc:'Turns to basalt as it cools.'},
{k:'acid',n:'Acid',c:'Chemistry',p:'liquid',d:106,col:[150,240,40],col2:[120,220,30],a:.45,e:.5,tag:'acid',desc:'Eats nearly everything.'},
{k:'honey',n:'Honey',c:'Life',p:'liquid',d:142,col:[240,160,28],col2:[224,140,20],a:.6,flow:.05,flam:.01,ign:170,burn:80,desc:'Extremely slow. Heals the living.'},
{k:'blood',n:'Blood',c:'Life',p:'liquid',d:106,col:[150,12,20],col2:[124,8,16],a:.8,flow:.5,hi:[100,'smoke'],life:[1200,2400],desc:'A god should not ask.'},
{k:'slime',n:'Slime',c:'Life',p:'liquid',d:112,col:[96,214,96],col2:[70,190,86],a:.55,flow:.1,flam:.02,ign:150,burn:60,tag:'spread',desc:'Slowly climbs over living things.'},
{k:'mercury',n:'Mercury',c:'Chemistry',p:'liquid',d:235,col:[190,194,204],col2:[160,166,178],flow:1,tag:'conductive',hi:[200,'toxicgas'],desc:'Sinks through everything.'},
{k:'liquidnitrogen',n:'Liquid nitrogen',c:'Water',p:'liquid',d:80,col:[190,226,255],col2:[164,210,250],a:.3,h0:0,keepHeat:1,cond:.8,life:[200,700],desc:'Freezes what it touches.'},
{k:'moltenglass',n:'Molten glass',c:'Fire',p:'liquid',d:160,col:[255,170,90],col2:[255,140,70],e:1.5,a:.7,flow:.1,h0:225,lo:[180,'glass'],tag:'hot',desc:'Cools clear.'},
{k:'molteniron',n:'Molten iron',c:'Fire',p:'liquid',d:225,col:[255,140,50],col2:[255,196,90],e:2.4,flow:.4,h0:250,lo:[190,'iron'],tag:'hot',desc:'Casts to iron.'},
{k:'moltengold',n:'Molten gold',c:'Fire',p:'liquid',d:245,col:[255,196,50],col2:[255,220,110],e:1.7,flow:.5,h0:235,lo:[180,'gold'],tag:'hot',desc:'Casts to gold.'},
{k:'holywater',n:'Holy water',c:'Divine',p:'liquid',d:99,col:[150,220,255],col2:[210,240,255],a:.35,e:.9,tag:'holy',hi:[110,'steam'],desc:'Heals land and people. Burns demons.'},
{k:'nitro',n:'Nitroglycerin',c:'Chemistry',p:'liquid',d:120,col:[220,236,170],col2:[204,224,150],a:.5,flam:1,ign:85,burn:1,tag:'explosive',blast:9,desc:'Do not drop.'},
// gases
{k:'steam',n:'Steam',c:'Water',p:'gas',d:.4,col:[220,228,236],col2:[204,214,226],a:.06,h0:110,lo:[70,'water'],life:[400,900],dieTo:'water',desc:'Rises, then rains.'},
{k:'smoke',n:'Smoke',c:'Fire',p:'gas',d:.5,col:[66,62,64],col2:[46,44,48],a:.12,h0:90,life:[80,260],desc:'Where there is fire.'},
{k:'methane',n:'Methane',c:'Chemistry',p:'gas',d:.6,col:[150,180,130],col2:[136,170,120],a:.05,flam:1,ign:110,burn:3,tag:'explosive',blast:2,desc:'Invisible until it is not.'},
{k:'toxicgas',n:'Toxic gas',c:'Chemistry',p:'gas',d:1.3,col:[150,190,40],col2:[120,170,30],a:.12,life:[500,1200],tag:'toxic',desc:'Hugs the ground. Kills quietly.'},
{k:'cloud',n:'Cloud',c:'Water',p:'gas',d:.2,col:[240,244,250],col2:[214,222,234],a:.16,life:[1200,2600],tag:'rain',desc:'Drifts at the ceiling and rains.'},
{k:'stormcloud',n:'Storm cloud',c:'Water',p:'gas',d:.2,col:[84,88,108],col2:[62,66,86],a:.25,life:[1200,2600],tag:'storm',desc:'Rain, and the odd bolt.'},
// fire & energy
{k:'fire',n:'Fire',c:'Fire',p:'fire',d:.3,col:[255,120,24],col2:[255,196,60],e:2.6,a:.35,h0:200,life:[14,46],dieTo:'smoke',tag:'hot',desc:'Climbs, spreads, consumes.'},
{k:'holyfire',n:'Holy fire',c:'Divine',p:'fire',d:.3,col:[120,170,255],col2:[230,240,255],e:3,a:.35,h0:255,life:[40,110],tag:'hot',desc:'White-blue. Purges corruption.'},
{k:'plasma',n:'Plasma',c:'Fire',p:'fire',d:.3,col:[214,90,255],col2:[120,150,255],e:3,a:.4,h0:255,keepHeat:1,life:[20,70],tag:'hot',desc:'Melts stone on contact.'},
{k:'spark',n:'Spark',c:'Fire',p:'fire',d:.3,col:[190,225,255],col2:[255,255,255],e:3,a:.8,h0:190,life:[3,9],tag:'electric',desc:'Runs through metal and brine.'},
// solids
{k:'stone',n:'Stone',c:'Earth',p:'solid',d:200,col:[124,124,130],col2:[104,104,112],hard:.6,hi:[245,'lava'],desc:'Shatters to gravel.'},
{k:'basalt',n:'Basalt',c:'Earth',p:'solid',d:205,col:[58,56,64],col2:[44,42,50],hard:.7,hi:[240,'lava'],desc:'Cooled lava.'},
{k:'obsidian',n:'Obsidian',c:'Earth',p:'solid',d:210,col:[30,20,44],col2:[20,14,32],hard:.92,hi:[253,'lava'],desc:'Lava met water.'},
{k:'grass',n:'Grass',c:'Life',p:'solid',d:155,col:[92,160,58],col2:[76,142,50],hard:.05,flam:.02,ign:120,burn:40,ash:'dirt',tag:'grass',desc:'Spreads across lit dirt.'},
{k:'wood',n:'Wood',c:'Life',p:'solid',d:90,col:[128,86,50],col2:[108,70,40],hard:.2,flam:.03,ign:130,burn:260,ash:'ash',desc:'Burns well.'},
{k:'leaves',n:'Leaves',c:'Life',p:'solid',d:60,col:[58,136,50],col2:[44,112,44],hard:.02,flam:.14,ign:110,burn:40,ash:'air',tag:'plant',desc:'Tinder with ambition.'},
{k:'vine',n:'Vine',c:'Life',p:'solid',d:60,col:[46,150,70],col2:[34,124,58],hard:.02,flam:.12,ign:110,burn:40,ash:'air',tag:'vine',desc:'Creeps along any surface.'},
{k:'flower',n:'Flowers',c:'Life',p:'solid',d:50,col:[255,110,160],col2:[255,214,80],hard:0,flam:.14,ign:110,burn:20,ash:'air',tag:'plant',desc:'Purely for joy.'},
{k:'mushroom',n:'Mushroom',c:'Life',p:'solid',d:60,col:[206,54,54],col2:[236,220,200],hard:.02,flam:.08,ign:110,burn:40,ash:'air',tag:'mushroom',desc:'Spreads in the dark and damp.'},
{k:'coral',n:'Coral',c:'Life',p:'solid',d:130,col:[255,120,110],col2:[250,90,170],hard:.1,tag:'coral',desc:'Grows only under water.'},
{k:'ice',n:'Ice',c:'Water',p:'solid',d:92,col:[176,218,246],col2:[156,204,240],a:.55,hard:.2,h0:28,hi:[66,'water'],desc:'Cold, clear, brief.'},
{k:'glass',n:'Glass',c:'Build',p:'solid',d:160,col:[200,230,232],col2:[190,222,226],a:.14,hard:.08,hi:[225,'moltenglass'],desc:'Shatters to sand.'},
{k:'brick',n:'Brick',c:'Build',p:'solid',d:190,col:[166,72,54],col2:[146,60,46],hard:.65,hi:[252,'lava'],desc:'Honest building.'},
{k:'planks',n:'Planks',c:'Build',p:'solid',d:90,col:[186,140,86],col2:[170,124,74],hard:.25,flam:.03,ign:130,burn:220,ash:'ash',desc:'Huts are made of this.'},
{k:'marble',n:'Marble',c:'Build',p:'solid',d:200,col:[236,232,226],col2:[216,212,210],hard:.7,hi:[250,'lava'],desc:'For temples. Yours.'},
{k:'iron',n:'Iron',c:'Build',p:'solid',d:220,col:[146,150,160],col2:[128,132,144],hard:.85,cond:.9,hi:[228,'molteniron'],tag:'conductive',desc:'Conducts. Rusts in water.'},
{k:'rust',n:'Rust',c:'Earth',p:'powder',d:170,col:[156,84,44],col2:[130,66,36],flow:.4,hi:[228,'molteniron'],desc:'Iron, given time.'},
{k:'gold',n:'Gold',c:'Build',p:'solid',d:245,col:[255,200,56],col2:[240,178,40],e:.08,hard:.6,cond:.9,hi:[212,'moltengold'],tag:'conductive',desc:'The Midas touch.'},
{k:'crystal',n:'Crystal',c:'Divine',p:'solid',d:180,col:[170,110,255],col2:[110,190,255],a:.6,e:.8,hard:.5,tag:'crystal',desc:'Grows, glows, chimes when struck.'},
{k:'bedrock',n:'Bedrock',c:'Build',p:'solid',d:255,col:[40,38,46],col2:[28,26,34],hard:1,tag:'eternal',desc:'Even you cannot break it. Erase can.'},
{k:'wax',n:'Wax',c:'Build',p:'solid',d:90,col:[242,228,190],col2:[232,214,170],hard:.1,hi:[100,'oil'],flam:.02,ign:130,burn:400,desc:'A candle in waiting.'},
{k:'sponge',n:'Sponge',c:'Build',p:'solid',d:50,col:[238,206,80],col2:[222,186,62],hard:.05,flam:.05,ign:140,burn:60,tag:'sponge',desc:'Drinks water until it is full.'},
{k:'flesh',n:'Corruption',c:'Divine',p:'solid',d:130,col:[110,20,70],col2:[70,10,60],e:.25,hard:.15,flam:.03,ign:150,burn:60,ash:'ash',tag:'corrupt',desc:'It spreads. Only holy things stop it.'},
{k:'lightstone',n:'Lightstone',c:'Divine',p:'solid',d:180,col:[255,236,190],col2:[255,220,150],e:2,hard:.6,desc:'Eternal lamp.'},
// items: single cells or placed as stamps
{k:'tnt',n:'TNT',c:'Items',p:'solid',d:150,col:[214,44,36],col2:[236,226,206],hard:0,flam:.6,ign:100,burn:30,tag:'explosive',blast:11,desc:'Lights from any flame.'},
{k:'c4',n:'Megabomb',c:'Items',p:'solid',d:150,col:[60,66,60],col2:[210,60,40],hard:.1,flam:.2,ign:150,burn:60,tag:'explosive',blast:24,desc:'A crater in a box.'},
{k:'firework',n:'Firework',c:'Items',p:'solid',d:90,col:[255,80,140],col2:[80,160,255],hard:0,flam:.8,ign:100,burn:12,tag:'firework',desc:'Light the ground under it.'},
{k:'fuse',n:'Fuse',c:'Items',p:'solid',d:90,col:[196,172,130],col2:[172,146,106],hard:0,flam:1,ign:100,burn:5,ash:'air',desc:'Draw a line, light the end.'},
{k:'spoutwater',n:'Water spring',c:'Items',p:'solid',d:250,col:[40,90,220],col2:[120,190,255],e:.6,hard:1,tag:'spout',emits:'water',desc:'Endless water.'},
{k:'spoutlava',n:'Lava vent',c:'Items',p:'solid',d:250,col:[200,50,10],col2:[70,30,26],e:1.4,hard:1,tag:'spout',emits:'lava',desc:'Endless lava.'},
{k:'spoutsand',n:'Sand spout',c:'Items',p:'solid',d:250,col:[210,170,90],col2:[120,90,50],e:.3,hard:1,tag:'spout',emits:'sand',desc:'Endless sand.'},
{k:'spoutfire',n:'Eternal flame',c:'Items',p:'solid',d:250,col:[255,110,30],col2:[90,40,30],e:1.6,hard:1,tag:'spout',emits:'fire',desc:'Never goes out.'},
{k:'drain',n:'Void drain',c:'Items',p:'solid',d:250,col:[14,8,24],col2:[70,20,120],e:.5,hard:1,tag:'void',desc:'Swallows whatever touches it.'},
{k:'cloner',n:'Cloner',c:'Items',p:'solid',d:250,col:[70,230,190],col2:[30,110,100],e:.8,hard:1,tag:'cloner',desc:'Copies the first thing that touches it.'},
{k:'heater',n:'Heater',c:'Items',p:'solid',d:250,col:[230,70,40],col2:[110,40,36],e:.9,h0:255,keepHeat:1,cond:1,hard:1,desc:'Always white hot.'},
{k:'cooler',n:'Cooler',c:'Items',p:'solid',d:250,col:[90,190,255],col2:[36,70,120],e:.6,h0:0,keepHeat:1,cond:1,hard:1,desc:'Always freezing.'},
{k:'fan',n:'Updraft',c:'Items',p:'solid',d:250,col:[200,214,220],col2:[110,130,142],e:.2,hard:1,tag:'fan',desc:'Blows loose matter skyward.'},
{k:'tesla',n:'Tesla coil',c:'Items',p:'solid',d:250,col:[150,110,255],col2:[190,120,60],e:1,hard:1,tag:'tesla',desc:'Arcs to nearby metal, water and people.'},
];
const DEF = {d:100,e:0,a:1,flow:1,flam:0,ign:255,burn:0,burnHeat:200,h0:60,cond:.15,hard:.1,ash:'air',dieTo:'air',tag:'',blast:0,keepHeat:0,desc:''};
export const MATS = M.map((m, id) => ({...DEF, col2: m.col, ...m, id}));
export const MID = Object.fromEntries(MATS.map(m => [m.k, m.id])); // MID.sand -> numeric id
// Contact reactions: when A touches B, with chance per tick, A becomes ra and B becomes rb.
// '=' leaves it as it is. Optional 5th: {heat: set both heats, ev: event type to emit, boom: blast radius}
export const REACTIONS = [
['water','lava','steam','obsidian',.35,{ev:'sizzle'}],['saltwater','lava','steam','obsidian',.35,{ev:'sizzle'}],['holywater','lava','steam','crystal',.3,{ev:'sizzle'}],
['water','fire','steam','air',.5,{ev:'sizzle'}],['saltwater','fire','steam','air',.5],['holywater','fire','=','air',.8],['mud','fire','=','air',.4],
['water','salt','saltwater','air',.05],['water','dirt','=','mud',.0015],['saltwater','iron','=','rust',.0015],['water','iron','=','rust',.0002],
['salt','ice','=','saltwater',.03],['salt','snow','=','saltwater',.06],['snow','lava','steam','=',.6],['ice','lava','steam','basalt',.3],
['water','sodium','steam','fire',.4,{boom:4}],['saltwater','sodium','steam','fire',.4,{boom:4}],['holywater','sodium','steam','fire',.4,{boom:4}],
['oil','salt','=','=',0],['water','acid','=','water',.004],['clay','water','=','=',0],['water','gunpowder','=','ash',.004],
['liquidnitrogen','lava','air','basalt',.4,{ev:'sizzle'}],['liquidnitrogen','water','air','ice',.3,{ev:'freeze'}],['liquidnitrogen','fire','air','air',.8],
['holywater','flesh','air','grass',.25,{ev:'holy'}],['fairydust','flesh','=','grass',.2,{ev:'holy'}],['holyfire','flesh','=','ash',.5],['lightstone','flesh','=','ash',.02],
['holywater','dirt','=','grass',.05],['holywater','sand','=','grass',.006],['holywater','ash','=','grass',.05],['holywater','toxicgas','=','air',.3],['holywater','blood','=','water',.05],
['fairydust','grass','=','flower',.004],['fairydust','dirt','=','grass',.05],['fairydust','stone','air','crystal',.002],['fairydust','lava','=','flower',.05],
['uranium','water','=','steam',.02],['uranium','grass','=','ash',.004],['uranium','dirt','=','=',0],['toxicgas','grass','=','dirt',.004],['toxicgas','leaves','=','air',.01],['toxicgas','flower','=','air',.02],
['mercury','gold','=','mercury',.002],['slime','salt','water','air',.05],['slime','grass','=','slime',.0008],['slime','leaves','=','slime',.002],
['blood','grass','air','flower',.004],['honey','flower','=','=',0],['flesh','blood','=','flesh',.1],['lava','sand','=','moltenglass',.01],['moltengold','iron','=','gold',.05],
['smoke','cloud','air','stormcloud',.01],['steam','cloud','cloud','=',.02],['spark','sand','=','glass',.3],['spark','water','=','=',0],['plasma','sand','=','moltenglass',.6],['plasma','stone','=','lava',.25],
];
// Order of the material tabs in the UI.
export const CATS = ['Earth','Water','Fire','Life','Chemistry','Build','Items','Divine'];
