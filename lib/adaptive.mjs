const levels=["Beginner","Intermediate","Advanced"];
export function adjustDifficulty(score,current){const i=Math.max(0,levels.indexOf(current));if(score>=80)return levels[Math.min(2,i+1)];if(score<50)return levels[Math.max(0,i-1)];return levels[i]}
export function unique(items){return [...new Set(items.filter(Boolean))]}
