export const passages=[
  'The city lights glow across the empty track. Steady hands guide each turn as the finish line comes into view.',
  'Rain taps against the glass while the engine warms up. A quiet breath is all you need before the lights go green.',
  'Across the bridge a ribbon of light leads the way home. Keep a steady rhythm and make every keystroke count.',
  'A silver moon hangs over the circuit. The crowd falls silent for a moment as two drivers roll up to the line.',
  'You catch a glimpse of the skyline in the mirror. The next corner opens into a long straight under the stars.',
  'Morning breaks over a narrow street. The lamps flicker out one by one as the first driver crosses the bridge.'
];
export function score(passage,keys){
  let text='',misses=0,count=0;
  for(const key of keys){
    if(key==='Backspace')text=text.slice(0,-1);
    else{if(key!==passage[text.length])misses++;count++;text+=key}
  }
  let progress=0;
  while(progress<text.length&&text[progress]===passage[progress])progress++;
  return {text,progress,accuracy:count?(count-misses)*100/count:100};
}
export const speed=(chars,ms)=>ms>0?Math.round(chars*12000/ms):0;
