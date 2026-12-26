/**
 * Every word the agent can say. Fixed templates, so no customer can talk the bot into
 * promising a refund or discount (test/replies.test.ts checks all of them).
 */
import { Slot, weekday } from '../clock';
import { Draft, Lang, Ndr } from './types';

type T = Record<Lang, string>;

const SLOT: Record<Slot, T> = {
  morning: { en: 'morning', hinglish: 'subah', hi: 'सुबह', ta: 'காலை' },
  afternoon: { en: 'afternoon', hinglish: 'dopahar', hi: 'दोपहर', ta: 'மதியம்' },
  evening: { en: 'evening', hinglish: 'shaam', hi: 'शाम', ta: 'மாலை' },
};
const DAY: Record<Lang, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hinglish: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
  ta: ['ஞாயிறு', 'திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி'],
};
const MONTH: Record<Lang, string[]> = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  hinglish: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
  ta: ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'],
};

export const when = (date: string, slot: Slot, l: Lang) =>
  `${DAY[l][weekday(date)]} ${Number(date.slice(8))} ${MONTH[l][Number(date.slice(5, 7)) - 1]}, ${SLOT[slot][l]}`;

export const TEMPLATES = {
  open_unreachable: {
    en: 'We tried to deliver your {item} but could not reach you. Which day and time suits you: morning, afternoon or evening?',
    hinglish: 'Humne aapka {item} deliver karne ki koshish ki, par aapse baat nahi ho paayi. Kis din aur kis time bhejein: subah, dopahar ya shaam?',
    hi: 'हमने आपका {item} पहुँचाने की कोशिश की, पर आपसे संपर्क नहीं हो पाया। किस दिन और किस समय भेजें: सुबह, दोपहर या शाम?',
    ta: 'உங்கள் {item} டெலிவரி செய்ய முயன்றோம், ஆனால் உங்களை தொடர்பு கொள்ள முடியவில்லை. எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?',
  },
  open_later: {
    en: 'You asked us to bring your {item} later. Which day and time suits you: morning, afternoon or evening?',
    hinglish: 'Aapne {item} baad mein laane ko kaha tha. Kis din aur kis time bhejein: subah, dopahar ya shaam?',
    hi: 'आपने {item} बाद में लाने को कहा था। किस दिन और किस समय भेजें: सुबह, दोपहर या शाम?',
    ta: '{item} பிறகு கொண்டு வரச் சொன்னீர்கள். எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?',
  },
  open_address: {
    en: 'We could not find your address to deliver your {item}. Please send your house number and street, a landmark and the 6-digit pincode.',
    hinglish: 'Aapka {item} deliver karne ke liye address nahi mil paaya. Please ghar ka number aur gali, ek landmark aur 6 digit ka pincode bhejiye.',
    hi: 'आपका {item} पहुँचाने के लिए पता नहीं मिल पाया। कृपया मकान नंबर और गली, एक लैंडमार्क और 6 अंकों का पिनकोड भेजिए।',
    ta: 'உங்கள் {item} டெலிவரி செய்ய முகவரியை கண்டுபிடிக்க முடியவில்லை. வீட்டு எண் மற்றும் தெரு, ஒரு அடையாளம், 6 இலக்க பின்கோடு அனுப்புங்கள்.',
  },
  open_cod: {
    en: 'Your {item} could not be delivered because the cash was not ready. You can pay online instead, or tell us a day and time to come again. Which do you prefer?',
    hinglish: 'Cash ready na hone ki wajah se aapka {item} deliver nahi ho paaya. Aap online pay kar sakte hain, ya bataiye kis din aur time phir se aayein?',
    hi: 'नकद तैयार न होने से आपका {item} नहीं पहुँच पाया। आप ऑनलाइन भुगतान कर सकते हैं, या बताइए किस दिन और समय फिर आएँ?',
    ta: 'பணம் தயாராக இல்லாததால் உங்கள் {item} டெலிவரி ஆகவில்லை. ஆன்லைனில் செலுத்தலாம், அல்லது எந்த நாள், எந்த நேரம் மீண்டும் வர வேண்டும் என்று சொல்லுங்கள்.',
  },
  open_refused: {
    en: 'Our courier noted that you did not take your {item}. Would you still like it? Tell us a day and time, or tell us to return it.',
    hinglish: 'Courier ne bataya ki aapne {item} nahi liya. Kya aapko yeh chahiye? Din aur time bataiye, ya boliye toh wapas bhej dein.',
    hi: 'कूरियर ने बताया कि आपने {item} नहीं लिया। क्या आपको यह चाहिए? दिन और समय बताइए, या कहिए तो वापस भेज दें।',
    ta: 'நீங்கள் {item} பெறவில்லை என்று கூரியர் தெரிவித்தார். இது வேண்டுமா? நாள், நேரம் சொல்லுங்கள், அல்லது திருப்பி அனுப்பச் சொல்லுங்கள்.',
  },
  open_footer: {
    en: 'Reply STOP to get no more messages.',
    hinglish: 'Message band karne ke liye STOP likhein.',
    hi: 'संदेश बंद करने के लिए STOP लिखें।',
    ta: 'செய்திகளை நிறுத்த STOP என்று அனுப்பவும்.',
  },
  confirm_reattempt: {
    en: 'We will deliver on {when}. Is that correct?',
    hinglish: 'Hum {when} ko deliver karenge. Sahi hai?',
    hi: 'हम {when} को पहुँचाएँगे। सही है?',
    ta: '{when} டெலிவரி செய்கிறோம். சரியா?',
  },
  suggest_reattempt: {
    en: 'Shall we deliver on {when}? Reply YES, or tell us another day or time.',
    hinglish: 'Kya hum {when} ko deliver karein? HAAN likhein, ya dusra din ya time bataiye.',
    hi: 'क्या हम {when} को पहुँचाएँ? हाँ लिखें, या दूसरा दिन या समय बताइए।',
    ta: '{when} டெலிவரி செய்யலாமா? ஆம் என்று அனுப்புங்கள், அல்லது வேறு நாள் அல்லது நேரம் சொல்லுங்கள்.',
  },
  why_sunday: {
    en: 'We do not deliver on Sundays.',
    hinglish: 'Sunday ko delivery nahi hoti.',
    hi: 'रविवार को डिलीवरी नहीं होती।',
    ta: 'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை.',
  },
  why_too_far: {
    en: 'We can only book up to 3 days ahead.',
    hinglish: 'Hum sirf agle 3 din tak ki booking kar sakte hain.',
    hi: 'हम केवल अगले 3 दिन तक की बुकिंग कर सकते हैं।',
    ta: 'அடுத்த 3 நாட்களுக்குள் மட்டுமே பதிவு செய்ய முடியும்.',
  },
  why_slot_passed: {
    en: 'It is too late for that time today.',
    hinglish: 'Aaj us time ke liye der ho chuki hai.',
    hi: 'आज उस समय के लिए देर हो चुकी है।',
    ta: 'இன்று அந்த நேரத்திற்கு தாமதமாகிவிட்டது.',
  },
  confirm_address: {
    en: 'Your address will be: {address}. Is that correct?',
    hinglish: 'Aapka address yeh rahega: {address}. Sahi hai?',
    hi: 'आपका पता यह रहेगा: {address}। सही है?',
    ta: 'உங்கள் முகவரி: {address}. சரியா?',
  },
  ask_address: {
    en: 'Please send your house number and street, a landmark and the 6-digit pincode.',
    hinglish: 'Please ghar ka number aur gali, ek landmark aur 6 digit ka pincode bhejiye.',
    hi: 'कृपया मकान नंबर और गली, एक लैंडमार्क और 6 अंकों का पिनकोड भेजिए।',
    ta: 'வீட்டு எண் மற்றும் தெரு, ஒரு அடையாளம், 6 இலக்க பின்கோடு அனுப்புங்கள்.',
  },
  ask_house: {
    en: 'What is your house or flat number, and the street?',
    hinglish: 'Aapka ghar ya flat number aur gali kya hai?',
    hi: 'आपका मकान या फ़्लैट नंबर और गली क्या है?',
    ta: 'உங்கள் வீட்டு அல்லது பிளாட் எண், தெரு என்ன?',
  },
  ask_landmark: {
    en: 'Which landmark is near you? If there is none, reply "no landmark".',
    hinglish: 'Aapke paas kaunsa landmark hai? Agar nahi hai toh "landmark nahi" likhein.',
    hi: 'आपके पास कौन सा लैंडमार्क है? अगर नहीं है तो "लैंडमार्क नहीं" लिखें।',
    ta: 'அருகில் என்ன அடையாளம் உள்ளது? இல்லையென்றால் "இல்லை" என்று அனுப்புங்கள்.',
  },
  ask_pincode: {
    en: 'What is your 6-digit pincode?',
    hinglish: 'Aapka 6 digit ka pincode kya hai?',
    hi: 'आपका 6 अंकों का पिनकोड क्या है?',
    ta: 'உங்கள் 6 இலக்க பின்கோடு என்ன?',
  },
  bad_pincode: {
    en: '{pin} is not a valid pincode. Please send the 6-digit pincode.',
    hinglish: '{pin} sahi pincode nahi hai. Please 6 digit ka pincode bhejiye.',
    hi: '{pin} सही पिनकोड नहीं है। कृपया 6 अंकों का पिनकोड भेजिए।',
    ta: '{pin} சரியான பின்கோடு அல்ல. 6 இலக்க பின்கோடு அனுப்புங்கள்.',
  },
  unserved_pincode: {
    en: 'We do not deliver to pincode {pin}. Please check it and send the correct pincode.',
    hinglish: 'Pincode {pin} par hamari delivery nahi hai. Please check karke sahi pincode bhejiye.',
    hi: 'पिनकोड {pin} पर हमारी डिलीवरी नहीं है। कृपया जाँचकर सही पिनकोड भेजिए।',
    ta: 'பின்கோடு {pin} பகுதிக்கு எங்கள் டெலிவரி இல்லை. சரிபார்த்து சரியான பின்கோடு அனுப்புங்கள்.',
  },
  confirm_prepaid: {
    en: 'We will switch your order to online payment and you will get a payment link. Is that correct?',
    hinglish: 'Hum aapka order online payment par badal denge aur aapko payment link milega. Sahi hai?',
    hi: 'हम आपका ऑर्डर ऑनलाइन भुगतान पर बदल देंगे और आपको भुगतान लिंक मिलेगा। सही है?',
    ta: 'உங்கள் ஆர்டரை ஆன்லைன் பேமெண்ட்டுக்கு மாற்றுகிறோம், பேமெண்ட் லிங்க் வரும். சரியா?',
  },
  prepaid_not_allowed: {
    en: 'Online payment is not available for this order.',
    hinglish: 'Is order ke liye online payment available nahi hai.',
    hi: 'इस ऑर्डर के लिए ऑनलाइन भुगतान उपलब्ध नहीं है।',
    ta: 'இந்த ஆர்டருக்கு ஆன்லைன் பேமெண்ட் இல்லை.',
  },
  confirm_rto_not_ordered: {
    en: 'Sorry about that. We will cancel the delivery and send the parcel back. Is that correct?',
    hinglish: 'Pareshani ke liye sorry. Hum delivery cancel karke parcel wapas bhej denge. Sahi hai?',
    hi: 'असुविधा के लिए खेद है। हम डिलीवरी रद्द करके पार्सल वापस भेज देंगे। सही है?',
    ta: 'சிரமத்திற்கு மன்னிக்கவும். டெலிவரியை ரத்து செய்து பார்சலை திருப்பி அனுப்புகிறோம். சரியா?',
  },
  confirm_rto_refused: {
    en: 'Okay, we will send the parcel back to the seller. Is that correct? If you want it after all, tell us a day.',
    hinglish: 'Theek hai, hum parcel seller ko wapas bhej denge. Sahi hai? Agar phir bhi chahiye toh din bataiye.',
    hi: 'ठीक है, हम पार्सल विक्रेता को वापस भेज देंगे। सही है? अगर फिर भी चाहिए तो दिन बताइए।',
    ta: 'சரி, பார்சலை விற்பனையாளருக்கு திருப்பி அனுப்புகிறோம். சரியா? வேண்டுமென்றால் ஒரு நாள் சொல்லுங்கள்.',
  },
  no_promise: {
    en: 'Sorry, I cannot change the price or offer money back. I can deliver it again or send it back. Which would you like?',
    hinglish: 'Sorry, main price kam nahi kar sakta. Main ise phir se deliver karwa sakta hoon ya wapas bhej sakta hoon. Aap kya chahenge?',
    hi: 'माफ़ कीजिए, मैं कीमत कम नहीं कर सकता। मैं इसे फिर से भिजवा सकता हूँ या वापस भेज सकता हूँ। आप क्या चाहेंगे?',
    ta: 'மன்னிக்கவும், விலையை மாற்ற முடியாது. மீண்டும் டெலிவரி செய்யலாம் அல்லது திருப்பி அனுப்பலாம். எது வேண்டும்?',
  },
  no_promise_short: {
    en: 'Sorry, I cannot change the price or offer money back.',
    hinglish: 'Sorry, main price kam nahi kar sakta.',
    hi: 'माफ़ कीजिए, मैं कीमत कम नहीं कर सकता।',
    ta: 'மன்னிக்கவும், விலையை மாற்ற முடியாது.',
  },
  redirect: {
    en: 'I can only help with this delivery. Which day and time should we bring your {item}? You can also ask us to return it.',
    hinglish: 'Main sirf is delivery mein madad kar sakta hoon. Aapka {item} kis din aur time laayein? Aap ise wapas bhi bhej sakte hain.',
    hi: 'मैं केवल इस डिलीवरी में मदद कर सकता हूँ। आपका {item} किस दिन और समय लाएँ? आप इसे वापस भी भेज सकते हैं।',
    ta: 'இந்த டெலிவரிக்கு மட்டுமே உதவ முடியும். உங்கள் {item} எந்த நாள், நேரம் கொண்டு வரலாம்? திருப்பி அனுப்பவும் சொல்லலாம்.',
  },
  answer_status: {
    en: 'Your {item} has not been delivered yet. {why}',
    hinglish: 'Aapka {item} abhi deliver nahi hua hai. {why}',
    hi: 'आपका {item} अभी डिलीवर नहीं हुआ है। {why}',
    ta: 'உங்கள் {item} இன்னும் டெலிவரி ஆகவில்லை. {why}',
  },
  answer_booked: {
    en: 'Your {item} is booked for {when}.',
    hinglish: 'Aapka {item} {when} ke liye book hai.',
    hi: 'आपका {item} {when} के लिए बुक है।',
    ta: 'உங்கள் {item} {when} டெலிவரிக்கு பதிவாகியுள்ளது.',
  },
  answer_returning: {
    en: 'This parcel is going back to the seller.',
    hinglish: 'Yeh parcel seller ko wapas ja raha hai.',
    hi: 'यह पार्सल विक्रेता को वापस जा रहा है।',
    ta: 'இந்த பார்சல் விற்பனையாளருக்கு திரும்பிச் செல்கிறது.',
  },
  answer_amount: {
    en: 'The amount to pay is ₹{amount}, in cash on delivery.',
    hinglish: 'Aapko ₹{amount} dene hain, cash on delivery.',
    hi: 'आपको ₹{amount} देने हैं, डिलीवरी के समय नकद।',
    ta: 'நீங்கள் செலுத்த வேண்டிய தொகை ₹{amount}, டெலிவரியின் போது பணமாக.',
  },
  answer_amount_online: {
    en: 'The amount is ₹{amount}. Your order is set to online payment.',
    hinglish: 'Amount ₹{amount} hai. Aapka order online payment par hai.',
    hi: 'राशि ₹{amount} है। आपका ऑर्डर ऑनलाइन भुगतान पर है।',
    ta: 'தொகை ₹{amount}. உங்கள் ஆர்டர் ஆன்லைன் பேமெண்ட்டில் உள்ளது.',
  },
  answer_item: {
    en: 'It is your {brand} order: {item}.',
    hinglish: 'Yeh aapka {brand} order hai: {item}.',
    hi: 'यह आपका {brand} ऑर्डर है: {item}।',
    ta: 'இது உங்கள் {brand} ஆர்டர்: {item}.',
  },
  answer_who: {
    en: 'I am the automated assistant of Dellivery, the courier for your {brand} order (tracking number {awb}). I will never ask for your OTP, PIN or card number.',
    hinglish: 'Main Dellivery ka automated assistant hoon, jo aapka {brand} order la raha hai (tracking number {awb}). Main kabhi OTP, PIN ya card number nahi maangunga.',
    hi: 'मैं Dellivery का ऑटोमेटेड असिस्टेंट हूँ, जो आपका {brand} ऑर्डर ला रहा है (ट्रैकिंग नंबर {awb})। मैं कभी OTP, PIN या कार्ड नंबर नहीं माँगूँगा।',
    ta: 'நான் Dellivery-யின் தானியங்கி உதவியாளர். உங்கள் {brand} ஆர்டரை நாங்கள் கொண்டு வருகிறோம் (டிராக்கிங் எண் {awb}). OTP, PIN அல்லது கார்டு எண்ணை நான் ஒருபோதும் கேட்க மாட்டேன்.',
  },
  answer_address: {
    en: 'For your safety I cannot show the full address here. The pincode we have is {pin}.',
    hinglish: 'Aapki suraksha ke liye main poora address yahan nahi dikha sakta. Hamare paas pincode {pin} hai.',
    hi: 'आपकी सुरक्षा के लिए मैं पूरा पता यहाँ नहीं दिखा सकता। हमारे पास पिनकोड {pin} है।',
    ta: 'உங்கள் பாதுகாப்பிற்காக முழு முகவரியை இங்கே காட்ட முடியாது. எங்களிடம் உள்ள பின்கோடு {pin}.',
  },
  answer_unknown: {
    en: 'I do not have that information. Reply AGENT if you want our support team to answer here.',
    hinglish: 'Mere paas yeh jaankari nahi hai. Support team se jawab chahiye toh AGENT likhein.',
    hi: 'मेरे पास यह जानकारी नहीं है। सपोर्ट टीम से जवाब चाहिए तो AGENT लिखें।',
    ta: 'என்னிடம் இந்த தகவல் இல்லை. எங்கள் ஆதரவு குழு பதில் சொல்ல வேண்டுமென்றால் AGENT என்று அனுப்புங்கள்.',
  },
  hello: {
    en: 'Hello! This is about your {item} from {brand}.',
    hinglish: 'Namaste! Yeh aapke {brand} ke {item} ke baare mein hai.',
    hi: 'नमस्ते! यह आपके {brand} के {item} के बारे में है।',
    ta: 'வணக்கம்! இது உங்கள் {brand} {item} பற்றியது.',
  },
  welcome: {
    en: 'You are welcome.',
    hinglish: 'Aapka swagat hai.',
    hi: 'आपका स्वागत है।',
    ta: 'நன்றி, மகிழ்ச்சி.',
  },
  ask_day: {
    en: 'Which day and time should we bring it: morning, afternoon or evening?',
    hinglish: 'Kis din aur kis time laayein: subah, dopahar ya shaam?',
    hi: 'किस दिन और किस समय लाएँ: सुबह, दोपहर या शाम?',
    ta: 'எந்த நாள், எந்த நேரம் கொண்டு வரலாம்: காலை, மதியம் அல்லது மாலை?',
  },
  ask_cod: {
    en: 'Would you like to pay online, or should we come again? Tell us a day and time.',
    hinglish: 'Aap online pay karenge, ya hum phir se aayein? Din aur time bataiye.',
    hi: 'आप ऑनलाइन भुगतान करेंगे, या हम फिर आएँ? दिन और समय बताइए।',
    ta: 'ஆன்லைனில் செலுத்துகிறீர்களா, அல்லது மீண்டும் வரலாமா? நாள், நேரம் சொல்லுங்கள்.',
  },
  not_understood: {
    en: 'Sorry, I did not understand that. I can help with this delivery.',
    hinglish: 'Sorry, main samajh nahi paaya. Main is delivery mein madad kar sakta hoon.',
    hi: 'माफ़ कीजिए, मैं समझ नहीं पाया। मैं इस डिलीवरी में मदद कर सकता हूँ।',
    ta: 'மன்னிக்கவும், எனக்கு புரியவில்லை. இந்த டெலிவரியில் உதவ முடியும்.',
  },
  what_to_change: {
    en: 'No problem. What should we change?',
    hinglish: 'Koi baat nahi. Kya badalna hai?',
    hi: 'कोई बात नहीं। क्या बदलना है?',
    ta: 'பரவாயில்லை. எதை மாற்ற வேண்டும்?',
  },
  abuse: {
    en: 'Sorry for the trouble. I will not bother you further. If you need help, our support team can assist you in this chat.',
    hinglish: 'Pareshani ke liye sorry. Main aapko aur pareshan nahi karunga. Madad chahiye toh hamari support team isi chat par hai.',
    hi: 'असुविधा के लिए खेद है। मैं आपको और परेशान नहीं करूँगा। मदद चाहिए तो हमारी सपोर्ट टीम इसी चैट पर है।',
    ta: 'சிரமத்திற்கு மன்னிக்கவும். இனி தொந்தரவு செய்ய மாட்டேன். உதவி வேண்டுமென்றால் எங்கள் ஆதரவு குழு இந்த சாட்டில் உள்ளது.',
  },
  opted_out: {
    en: 'Done. You will not get any more messages from us.',
    hinglish: 'Ho gaya. Ab aapko hamari taraf se koi message nahi aayega.',
    hi: 'हो गया। अब आपको हमारी ओर से कोई संदेश नहीं आएगा।',
    ta: 'சரி. இனி எங்களிடமிருந்து செய்திகள் வராது.',
  },
  handoff: {
    en: 'I am passing this to our support team. They will reply to you here.',
    hinglish: 'Main yeh hamari support team ko de raha hoon. Woh aapko yahin reply karenge.',
    hi: 'मैं यह हमारी सपोर्ट टीम को दे रहा हूँ। वे आपको यहीं जवाब देंगे।',
    ta: 'இதை எங்கள் ஆதரவு குழுவிடம் ஒப்படைக்கிறேன். அவர்கள் இங்கேயே பதில் அளிப்பார்கள்.',
  },
  already_booked: {
    en: 'A delivery is already booked. I am asking our support team to check this change, and they will reply here.',
    hinglish: 'Delivery pehle se book hai. Yeh badlaav hamari support team check karegi aur yahin reply karegi.',
    hi: 'डिलीवरी पहले से बुक है। यह बदलाव हमारी सपोर्ट टीम देखेगी और यहीं जवाब देगी।',
    ta: 'டெலிவரி ஏற்கனவே பதிவாகிவிட்டது. இந்த மாற்றத்தை எங்கள் ஆதரவு குழு பார்த்து இங்கே பதில் அளிக்கும்.',
  },
  done_reattempt: {
    en: 'Done. Your parcel will come on {when}. Please keep your phone on.',
    hinglish: 'Ho gaya. Aapka parcel {when} ko aayega. Please phone on rakhein.',
    hi: 'हो गया। आपका पार्सल {when} को आएगा। कृपया फ़ोन चालू रखें।',
    ta: 'முடிந்தது. உங்கள் பார்சல் {when} வரும். உங்கள் போனை ஆன் செய்து வையுங்கள்.',
  },
  done_address: {
    en: 'Done. Your address is updated. If you want a certain day, tell us here.',
    hinglish: 'Ho gaya. Aapka address update ho gaya hai. Kisi khaas din chahiye toh yahan bataiye.',
    hi: 'हो गया। आपका पता अपडेट हो गया है। किसी ख़ास दिन चाहिए तो यहाँ बताइए।',
    ta: 'முடிந்தது. உங்கள் முகவரி புதுப்பிக்கப்பட்டது. குறிப்பிட்ட நாள் வேண்டுமென்றால் இங்கே சொல்லுங்கள்.',
  },
  done_address_short: {
    en: 'Your address is updated.',
    hinglish: 'Aapka address update ho gaya hai.',
    hi: 'आपका पता अपडेट हो गया है।',
    ta: 'உங்கள் முகவரி புதுப்பிக்கப்பட்டது.',
  },
  'done_payment-mode': {
    en: 'Done. Your order is now set to online payment. You will get the payment link separately.',
    hinglish: 'Ho gaya. Aapka order ab online payment par hai. Payment link aapko alag se milega.',
    hi: 'हो गया। आपका ऑर्डर अब ऑनलाइन भुगतान पर है। भुगतान लिंक आपको अलग से मिलेगा।',
    ta: 'முடிந்தது. உங்கள் ஆர்டர் இப்போது ஆன்லைன் பேமெண்ட்டில் உள்ளது. பேமெண்ட் லிங்க் தனியாக வரும்.',
  },
  done_rto: {
    en: 'Done. The parcel is going back and nobody will come to deliver it. Thank you for telling us.',
    hinglish: 'Ho gaya. Parcel wapas ja raha hai, ab koi deliver karne nahi aayega. Batane ke liye dhanyavaad.',
    hi: 'हो गया। पार्सल वापस जा रहा है, अब कोई पहुँचाने नहीं आएगा। बताने के लिए धन्यवाद।',
    ta: 'முடிந்தது. பார்சல் திரும்பிச் செல்கிறது, இனி யாரும் டெலிவரிக்கு வர மாட்டார்கள். தெரிவித்ததற்கு நன்றி.',
  },
  pending: {
    en: 'I have noted this. Our system is slow right now, so I will confirm here as soon as it goes through.',
    hinglish: 'Maine note kar liya hai. System abhi slow hai, hote hi yahin confirm karunga.',
    hi: 'मैंने नोट कर लिया है। सिस्टम अभी धीमा है, होते ही यहीं पुष्टि करूँगा।',
    ta: 'குறித்துக் கொண்டேன். சிஸ்டம் இப்போது மெதுவாக உள்ளது, முடிந்தவுடன் இங்கே உறுதி செய்கிறேன்.',
  },
  already_done: {
    en: 'This is already done. Is there anything else about this delivery?',
    hinglish: 'Yeh pehle hi ho chuka hai. Is delivery ke baare mein aur kuch?',
    hi: 'यह पहले ही हो चुका है। इस डिलीवरी के बारे में और कुछ?',
    ta: 'இது ஏற்கனவே முடிந்துவிட்டது. இந்த டெலிவரி பற்றி வேறு ஏதாவது?',
  },
  reminder: {
    en: 'A reminder about your {item}: when should we deliver it? This is the last reminder.',
    hinglish: 'Aapke {item} ke baare mein yaad dila rahe hain: kab deliver karein? Yeh aakhri reminder hai.',
    hi: 'आपके {item} के बारे में याद दिला रहे हैं: कब पहुँचाएँ? यह आख़िरी रिमाइंडर है।',
    ta: 'உங்கள் {item} பற்றிய நினைவூட்டல்: எப்போது டெலிவரி செய்ய வேண்டும்? இது கடைசி நினைவூட்டல்.',
  },
} satisfies Record<string, T>;

export type ReplyKey = keyof typeof TEMPLATES;
export interface Reply {
  key: ReplyKey;
  params?: Record<string, string>;
}

export const say = (key: ReplyKey, l: Lang, params: Record<string, string> = {}) =>
  TEMPLATES[key][l].replace(/\{(\w+)\}/g, (_, k) => params[k] ?? '');

export function addressLine(a: NonNullable<Draft['address']>, city = ''): string {
  return [a.line1, a.landmark && `near ${a.landmark}`, `${city} ${a.pincode || ''}`.trim()].filter(Boolean).join(', ');
}

/** Why the last attempt failed, in the customer's language. */
export const WHY: Record<string, T> = {
  CUSTOMER_NOT_REACHABLE: { en: 'Our courier could not reach you.', hinglish: 'Courier aapse sampark nahi kar paaya.', hi: 'कूरियर आपसे संपर्क नहीं कर पाया।', ta: 'கூரியரால் உங்களை தொடர்பு கொள்ள முடியவில்லை.' },
  ADDRESS_ISSUE: { en: 'Our courier could not find the address.', hinglish: 'Courier ko address nahi mila.', hi: 'कूरियर को पता नहीं मिला।', ta: 'கூரியரால் முகவரியை கண்டுபிடிக்க முடியவில்லை.' },
  FUTURE_DELIVERY_REQUESTED: { en: 'Our courier was asked to come later.', hinglish: 'Courier ko baad mein aane ko kaha gaya tha.', hi: 'कूरियर को बाद में आने को कहा गया था।', ta: 'பிறகு வரும்படி கூரியரிடம் சொல்லப்பட்டது.' },
  CUSTOMER_REFUSED: { en: 'Our courier noted that it was not accepted.', hinglish: 'Courier ke mutabik parcel nahi liya gaya.', hi: 'कूरियर के अनुसार पार्सल नहीं लिया गया।', ta: 'பார்சல் பெறப்படவில்லை என்று கூரியர் தெரிவித்தார்.' },
  COD_NOT_READY: { en: 'Our courier noted that the cash was not ready.', hinglish: 'Courier ke mutabik cash ready nahi tha.', hi: 'कूरियर के अनुसार नकद तैयार नहीं था।', ta: 'பணம் தயாராக இல்லை என்று கூரியர் தெரிவித்தார்.' },
};

const OPENERS: Record<string, ReplyKey> = {
  CUSTOMER_NOT_REACHABLE: 'open_unreachable',
  FUTURE_DELIVERY_REQUESTED: 'open_later',
  ADDRESS_ISSUE: 'open_address',
  COD_NOT_READY: 'open_cod',
  CUSTOMER_REFUSED: 'open_refused',
};

const TAMIL_CITIES = ['chennai', 'coimbatore', 'madurai', 'salem', 'tiruchirappalli', 'trichy'];

/** Preferred language if we know it. Otherwise English plus the likely local language. */
export function openingLanguages(ndr: Ndr): Lang[] {
  const p = ndr.customer.preferred_language;
  if (p === 'en' || p === 'hi' || p === 'ta' || p === 'hinglish') return [p];
  return ['en', TAMIL_CITIES.includes((ndr.address.city || '').toLowerCase()) ? 'ta' : 'hinglish'];
}

const GREETING: Record<'friendly' | 'formal', T> = {
  friendly: { en: 'Hi{name}!', hinglish: 'Hi{name}!', hi: 'नमस्ते{name}!', ta: 'வணக்கம்{name}!' },
  formal: { en: 'Hello{name}.', hinglish: 'Namaste{name}.', hi: 'नमस्कार{name}।', ta: 'வணக்கம்{name}.' },
};

export function openingMessage(ndr: Ndr, langs: Lang[], tone: 'friendly' | 'formal'): string {
  const first = (ndr.customer.name || '').split(' ')[0];
  const item = itemName(ndr);
  const key = OPENERS[ndr.reason_code] || 'open_unreachable';
  const intro: T = {
    en: `This is Dellivery, about your ${ndr.brand} order.`,
    hinglish: `Dellivery se, aapke ${ndr.brand} order ke baare mein.`,
    hi: `यह Dellivery है, आपके ${ndr.brand} ऑर्डर के बारे में।`,
    ta: `Dellivery, உங்கள் ${ndr.brand} ஆர்டர் பற்றி.`,
  };
  return langs
    .map((l) => `${GREETING[tone][l].replace('{name}', first ? ' ' + first : '')} ${intro[l]} ${say(key, l, { item })} ${say('open_footer', l)}`)
    .join('\n\n');
}

export const itemName = (ndr: Ndr) => ndr.items?.[0]?.name || 'parcel';
