/** Question, time and filler words (English and common Hinglish) that say nothing about the topic. */
const NOT_TOPIC = new Set(
  (
    'a an the and or but if of to in on at by for with from about as into over after before ' +
    'i me my mine myself we us our you your he she it they them their this that these those ' +
    'is am are was were be been being do does did done have has had having will would can could ' +
    'should shall may might must not no yes so than too very just also ever even there here ' +
    'what when where which who whom whose why how whats show tell list find give all any some ' +
    'every each time times first last latest recent recently most more less many much often ' +
    'start started begin began today yesterday tomorrow day days week weeks month months year ' +
    'years this next ago happiest saddest best worst happy sad ' +
    'kya kab kahan kaise kyun main maine mera meri mere hum humne ka ki ke ko se hai tha thi the ' +
    'aur ya bhi nahi pehli baar aakhri aaj kal saal'
  ).split(' '),
);

/** The words of a question that name its topic, for a keyword search that ORs them. */
export function topicWords(question: string): string[] {
  const words = question
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s'-]/gu, ' ')
    .split(/\s+/)
    .map((w) => (/[^'-](?:.*[^'-])?/.exec(w)?.[0] ?? '').replace(/'s$/, ''))
    .filter((w) => w.length >= 2 && !NOT_TOPIC.has(w) && !/^\d{1,2}$/.test(w));
  return [...new Set(words)];
}
