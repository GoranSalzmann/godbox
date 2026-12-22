// Powers and worlds. Metadata only: behaviour lives in powers.js and worlds.js.
// mode: tap  = fires once on press
//       hold = down, then move every frame while held, then up
export const POWERS = [
{id:'hand',n:'Hand of God',g:'Touch',mode:'hold',r:7,desc:'Seize matter and people. Drag, then let go to throw.'},
{id:'push',n:'Divine wind',g:'Touch',mode:'hold',r:10,desc:'Blast loose matter away from you.'},
{id:'raise',n:'Raise land',g:'Touch',mode:'hold',r:9,desc:'Pull mountains out of the ground.'},
{id:'lower',n:'Sink land',g:'Touch',mode:'hold',r:9,desc:'Press valleys into the world.'},
{id:'midas',n:'Midas touch',g:'Touch',mode:'hold',r:4,desc:'Everything you stroke turns to gold.'},
{id:'lightning',n:'Lightning',g:'Wrath',mode:'tap',r:4,desc:'One bolt, exactly there.'},
{id:'meteor',n:'Meteor',g:'Wrath',mode:'tap',r:7,desc:'A burning rock from the edge of the sky.'},
{id:'meteorshower',n:'Meteor storm',g:'Wrath',mode:'tap',r:20,desc:'Ten seconds of falling stars.'},
{id:'firebreath',n:'Hellfire beam',g:'Wrath',mode:'hold',r:3,desc:'A beam from heaven that melts stone.'},
{id:'nuke',n:'Annihilate',g:'Wrath',mode:'tap',r:30,desc:'Flash. Silence. Mushroom cloud.'},
{id:'blackhole',n:'Black hole',g:'Wrath',mode:'tap',r:16,desc:'Eats the world for a while, then lets go.'},
{id:'tornado',n:'Tornado',g:'Disaster',mode:'tap',r:9,desc:'Wanders off with your village.'},
{id:'earthquake',n:'Earthquake',g:'Disaster',mode:'tap',r:28,desc:'Cracks the ground and topples the proud.'},
{id:'volcano',n:'Volcano',g:'Disaster',mode:'tap',r:14,desc:'Grows a cone, then erupts.'},
{id:'tsunami',n:'Tsunami',g:'Disaster',mode:'tap',r:30,desc:'A wall of water crosses the map.'},
{id:'blizzard',n:'Blizzard',g:'Disaster',mode:'tap',r:26,desc:'Snow, and a killing cold.'},
{id:'plague',n:'Corruption',g:'Disaster',mode:'tap',r:4,desc:'Plant something that spreads.'},
{id:'rain',n:'Bring rain',g:'Miracle',mode:'tap',r:22,desc:'Clouds gather and water the land.'},
{id:'bloom',n:'Bloom',g:'Miracle',mode:'hold',r:9,desc:'Grass, flowers and trees rush up under your hand.'},
{id:'heal',n:'Blessing',g:'Miracle',mode:'tap',r:14,desc:'Heals the living, purges corruption, ends fires.'},
{id:'parting',n:'Part the sea',g:'Miracle',mode:'tap',r:12,desc:'Hold the water back for twenty seconds.'},
{id:'temple',n:'Raise a temple',g:'Miracle',mode:'tap',r:9,desc:'Marble columns rise. Worshippers follow.'},
{id:'manna',n:'Manna',g:'Miracle',mode:'tap',r:12,desc:'Food, seeds and gold dust from the sky.'},
{id:'villager',n:'Create people',g:'Life',mode:'tap',r:3,desc:'Shape a few people from clay.'},
{id:'sheep',n:'Create sheep',g:'Life',mode:'tap',r:3,desc:'Woolly, harmless, flammable.'},
{id:'wolf',n:'Create wolves',g:'Life',mode:'tap',r:3,desc:'The sheep will notice.'},
{id:'bird',n:'Create birds',g:'Life',mode:'tap',r:4,desc:'A flock that circles the peaks.'},
{id:'fish',n:'Create fish',g:'Life',mode:'tap',r:4,desc:'Needs water. Obviously.'},
{id:'demon',n:'Summon demon',g:'Life',mode:'tap',r:3,desc:'Burns things for fun. Holy water ends it.'},
{id:'golem',n:'Awaken golem',g:'Life',mode:'tap',r:3,desc:'A stone guardian that hunts demons and wolves.'},
{id:'timestop',n:'Stop time',g:'Cosmos',mode:'tap',r:0,desc:'Freeze the world. You can still act.'},
{id:'gravity',n:'Flip gravity',g:'Cosmos',mode:'tap',r:0,desc:'Loose matter falls up. Again to undo.'},
{id:'daynight',n:'Turn the sky',g:'Cosmos',mode:'tap',r:0,desc:'Swing from day to night and back.'},
{id:'rewind',n:'Rewind',g:'Cosmos',mode:'tap',r:0,desc:'Take back the last thing you did.'},
];
export const POWER_GROUPS = ['Touch','Wrath','Disaster','Miracle','Life','Cosmos'];
export const WORLDS = [
{id:'eden',n:'Eden',desc:'Green hills, a lake, a village that has just noticed you.'},
{id:'volcano',n:'Volcano island',desc:'A live crater in a warm sea.'},
{id:'desert',n:'Dune sea',desc:'Dunes, a pyramid, one oasis.'},
{id:'winter',n:'Winter valley',desc:'Frozen lake, snowy pines, warm huts.'},
{id:'city',n:'Doomed city',desc:'Brick, glass and iron towers. You know what to do.'},
{id:'caverns',n:'Crystal caverns',desc:'A cutaway underworld of lava, water and crystal.'},
{id:'lab',n:'Alchemy lab',desc:'Glass tanks of everything, side by side.'},
{id:'blank',n:'The void',desc:'Bare stone. Let there be something.'},
];
// Titles earned by worship (life.js sends stats.worship; UI shows the title).
export const RANKS = [[0,'Forgotten spirit'],[20,'Local rumour'],[60,'Hill god'],[140,'Minor deity'],[300,'Patron god'],[600,'Great god'],[1200,'Sky father or mother'],[2500,'Almighty']];
