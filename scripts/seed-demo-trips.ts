import "dotenv/config";
import { ExpenseCategory } from "@prisma/client";
import { prisma } from "../src/lib/prisma.js";

type SeedLocation = {
  key: string;
  title: string;
  lat: number;
  lng: number;
};

type SeedActivity = {
  day: number;
  start: string;
  end: string;
  title: string;
  description?: string;
  location?: string;
  address?: string;
};

type SeedExpense = {
  title: string;
  amount: number;
  category: ExpenseCategory;
  day: number;
  notes?: string;
};

type SeedTrip = {
  title: string;
  description: string;
  imageUrl: string;
  startOffset: number;
  durationDays: number;
  locations: SeedLocation[];
  activities: SeedActivity[];
  expenses: SeedExpense[];
  budget: {
    currency: string;
    totalAmount: number;
    categoryBudgets: Partial<Record<ExpenseCategory, number>>;
  };
};

const A = (
  day: number,
  start: string,
  end: string,
  title: string,
  description: string,
  location?: string,
): SeedActivity => ({ day, start, end, title, description, location });

const E = (
  day: number,
  title: string,
  amount: number,
  category: ExpenseCategory,
  notes?: string,
): SeedExpense => ({ day, title, amount, category, notes });

const demoTrips: SeedTrip[] = [
  {
    title: "Tokyo & Kyoto: Neon, Temples and Shinkansen",
    description:
      "Five days across Japan's two great travel cities. Start among Tokyo's neon neighbourhoods, then ride the Shinkansen to Kyoto for shrine mornings, bamboo groves and lantern-lit dinners.",
    imageUrl:
      "https://images.unsplash.com/photo-1540959733332-eab4deabeeaf?auto=format&fit=crop&w=1600&q=80",
    startOffset: -24,
    durationDays: 5,
    locations: [
      { key: "shinjuku", title: "Shinjuku Gyoen", lat: 35.6852, lng: 139.71 },
      { key: "shibuya", title: "Shibuya Crossing", lat: 35.6595, lng: 139.7005 },
      { key: "asakusa", title: "Senso-ji Temple", lat: 35.7148, lng: 139.7967 },
      { key: "skytree", title: "Tokyo Skytree", lat: 35.7101, lng: 139.8107 },
      { key: "fushimi", title: "Fushimi Inari Taisha", lat: 34.9671, lng: 135.7727 },
      { key: "kiyomizu", title: "Kiyomizu-dera", lat: 34.9949, lng: 135.785 },
      { key: "arashiyama", title: "Arashiyama Bamboo Grove", lat: 35.017, lng: 135.6712 },
    ],
    activities: [
      A(0, "14:00", "15:30", "Arrive in Tokyo and check in", "Settle into the Shinjuku area and pick up a Suica card for the week.", "shinjuku"),
      A(0, "16:00", "17:30", "Golden-hour walk in Shinjuku Gyoen", "Ease into the trip with a slow loop through the garden's lawns and cherry trees.", "shinjuku"),
      A(0, "18:30", "19:30", "Shibuya Crossing at dusk", "Watch the world's busiest crossing light up, then browse the nearby bookshops.", "shibuya"),
      A(0, "20:00", "21:30", "Yakitori dinner in Omoide Yokocho", "Tiny smoky alleys, skewers and cold drinks — the perfect first Tokyo meal.", "shinjuku"),
      A(1, "08:30", "10:00", "Breakfast at Tsukiji Outer Market", "Graze on tamagoyaki, grilled scallops and fresh uni before the crowds arrive.", "asakusa"),
      A(1, "11:00", "12:30", "Senso-ji and Nakamise Street", "Enter through Kaminarimon, make a wish at the temple and shop for souvenirs.", "asakusa"),
      A(1, "14:30", "16:00", "Tokyo Skytree observation deck", "See the city stretch to Mount Fuji on a clear afternoon.", "skytree"),
      A(1, "18:30", "20:00", "Akihabara arcades and electronics", "Dig through retro games, anime shops and multi-floor arcades.", "skytree"),
      A(2, "08:00", "10:00", "Shinkansen to Kyoto", "Ride the bullet train from Tokyo Station and watch the suburbs turn into mountains.", "fushimi"),
      A(2, "12:00", "13:30", "Lunch at Nishiki Market", "A narrow food street of pickles, tofu doughnuts and Kyoto-style snacks.", "fushimi"),
      A(2, "15:00", "16:30", "Gion and the Kamo River", "Walk the old geisha district and follow the river toward Pontocho.", "kiyomizu"),
      A(2, "18:30", "20:00", "Pontocho alley dinner", "Lanterns, tiny restaurants and a quiet riverside walk to end the day.", "kiyomizu"),
      A(3, "08:00", "10:30", "Fushimi Inari before the crowds", "Climb through thousands of vermilion torii gates while the forest is still quiet.", "fushimi"),
      A(3, "11:00", "13:00", "Kiyomizu-dera and the hillside lanes", "Visit the wooden stage, then wander Sannenzaka and Ninenzaka.", "kiyomizu"),
      A(3, "15:00", "16:30", "Tea and sweets in Higashiyama", "Take a slow matcha break in a restored machiya townhouse.", "kiyomizu"),
      A(3, "18:30", "20:00", "Kaiseki dinner in Gion", "A seasonal multi-course dinner in Kyoto's most atmospheric district.", "kiyomizu"),
      A(4, "08:00", "09:30", "Arashiyama Bamboo Grove", "Walk the green corridor early, then continue to the riverbank.", "arashiyama"),
      A(4, "10:00", "11:30", "Tenryu-ji temple garden", "A UNESCO garden framed by forested mountains.", "arashiyama"),
      A(4, "12:30", "14:00", "Sagano Romantic Train", "A scenic open-window ride through the Hozu River valley.", "arashiyama"),
      A(4, "16:00", "17:00", "Kyoto Station and departure", "Pick up last-minute souvenirs before the train onward.", "fushimi"),
    ],
    expenses: [
      E(0, "Airport transfer and Suica", 4200, ExpenseCategory.TRANSPORT, "Narita Express + IC card"),
      E(1, "Tokyo hotel", 38000, ExpenseCategory.ACCOMMODATION),
      E(1, "Tsukiji breakfast and temples", 5200, ExpenseCategory.FOOD),
      E(2, "Shinkansen tickets", 28000, ExpenseCategory.TRANSPORT, "Tokyo to Kyoto"),
      E(3, "Kyoto ryokan", 45000, ExpenseCategory.ACCOMMODATION),
      E(3, "Temple entries and tea", 3200, ExpenseCategory.ACTIVITIES),
      E(4, "Arashiyama train and lunch", 4800, ExpenseCategory.ACTIVITIES),
    ],
    budget: {
      currency: "JPY",
      totalAmount: 120000,
      categoryBudgets: {
        [ExpenseCategory.TRANSPORT]: 40000,
        [ExpenseCategory.ACCOMMODATION]: 60000,
        [ExpenseCategory.FOOD]: 12000,
        [ExpenseCategory.ACTIVITIES]: 8000,
      },
    },
  },
  {
    title: "Bangkok & Chiang Mai: Street Food and Temples",
    description:
      "A five-day Thailand sampler: royal palaces and riverboats in Bangkok, then temple mornings, night markets and mountain views in Chiang Mai.",
    imageUrl:
      "https://images.unsplash.com/photo-1508009603885-50cf7c579365?auto=format&fit=crop&w=1600&q=80",
    startOffset: -37,
    durationDays: 5,
    locations: [
      { key: "watpho", title: "Wat Pho", lat: 13.7465, lng: 100.4927 },
      { key: "grandpalace", title: "Grand Palace", lat: 13.75, lng: 100.4914 },
      { key: "watarun", title: "Wat Arun", lat: 13.7437, lng: 100.4889 },
      { key: "yaowarat", title: "Yaowarat Road", lat: 13.74, lng: 100.51 },
      { key: "doisuthep", title: "Doi Suthep", lat: 18.8047, lng: 98.9216 },
      { key: "oldcity", title: "Chiang Mai Old City", lat: 18.7883, lng: 98.9853 },
    ],
    activities: [
      A(0, "13:00", "14:30", "Arrive in Bangkok and check in", "Stay near the river so the temples and night markets are easy to reach.", "watpho"),
      A(0, "15:00", "17:00", "Wat Pho and the Reclining Buddha", "See the giant golden Buddha and the temple's peaceful courtyards.", "watpho"),
      A(0, "17:30", "18:30", "Chao Phraya riverboat", "Take the orange-flag boat past Wat Arun and the old warehouses.", "watarun"),
      A(0, "19:30", "21:00", "Asiatique night market", "Riverfront stalls, seafood and a slow Ferris wheel ride.", "watarun"),
      A(1, "08:30", "11:00", "Grand Palace and Emerald Buddha", "Go early for cooler air and fewer tour groups.", "grandpalace"),
      A(1, "11:30", "13:00", "Wat Arun across the river", "Climb the porcelain-studded prangs and look back at the palace skyline.", "watarun"),
      A(1, "14:00", "16:00", "Chinatown lanes and gold shops", "Explore Talat Noi's street art and the old shophouses.", "yaowarat"),
      A(1, "18:30", "21:00", "Yaowarat street-food crawl", "Charcoal grills, oyster omelettes, mango sticky rice and cold Thai tea.", "yaowarat"),
      A(2, "08:00", "09:30", "Fly to Chiang Mai", "A short morning flight north to the mountains.", "oldcity"),
      A(2, "10:30", "12:30", "Old City temple loop", "Visit Wat Chedi Luang, Wat Phra Singh and the quiet side lanes.", "oldcity"),
      A(2, "13:30", "15:00", "Nimmanhaemin cafe stop", "Coffee, air-conditioning and a break from the midday heat.", "oldcity"),
      A(2, "18:00", "19:30", "Night Bazaar", "Hill-tribe crafts, silk and cheap eats under the lights.", "oldcity"),
      A(2, "20:00", "21:30", "Khantoke dinner", "Northern Thai dishes with music and dance performances.", "oldcity"),
      A(3, "08:00", "10:00", "Doi Suthep mountain temple", "Climb the naga staircase for views over Chiang Mai.", "doisuthep"),
      A(3, "11:30", "15:30", "Ethical elephant sanctuary", "Feed, walk with and bathe rescued elephants — no riding.", "doisuthep"),
      A(3, "18:00", "21:00", "Sunday Walking Street", "The old city's biggest weekly market, full of food and handmade crafts.", "oldcity"),
      A(4, "09:00", "10:30", "Warorot Market", "Local ingredients, dried fruit and northern sausages.", "oldcity"),
      A(4, "11:00", "12:30", "Riverside lunch and departure", "A final pad thai by the Ping River before the airport.", "oldcity"),
    ],
    expenses: [
      E(0, "Bangkok hotel", 6500, ExpenseCategory.ACCOMMODATION),
      E(0, "Wat Pho and riverboat", 900, ExpenseCategory.ACTIVITIES),
      E(1, "Grand Palace tickets", 500, ExpenseCategory.ACTIVITIES),
      E(1, "Yaowarat food crawl", 1200, ExpenseCategory.FOOD),
      E(2, "Flight to Chiang Mai", 3200, ExpenseCategory.TRANSPORT),
      E(3, "Elephant sanctuary", 2400, ExpenseCategory.ACTIVITIES),
      E(3, "Chiang Mai hotel", 4800, ExpenseCategory.ACCOMMODATION),
      E(4, "Market snacks and airport", 700, ExpenseCategory.FOOD),
    ],
    budget: {
      currency: "THB",
      totalAmount: 25000,
      categoryBudgets: {
        [ExpenseCategory.TRANSPORT]: 6000,
        [ExpenseCategory.ACCOMMODATION]: 12000,
        [ExpenseCategory.FOOD]: 4000,
        [ExpenseCategory.ACTIVITIES]: 3000,
      },
    },
  },
  {
    title: "Istanbul: Two Continents in Four Days",
    description:
      "Four days around the Bosphorus, from Ottoman palaces and Byzantine mosaics to ferry rides, baklava and the coffee houses of Beyoglu.",
    imageUrl:
      "https://images.unsplash.com/photo-1524231757912-21f4fe3a7200?auto=format&fit=crop&w=1600&q=80",
    startOffset: -77,
    durationDays: 4,
    locations: [
      { key: "hagia", title: "Hagia Sophia", lat: 41.0086, lng: 28.9802 },
      { key: "blue", title: "Blue Mosque", lat: 41.0054, lng: 28.9768 },
      { key: "topkapi", title: "Topkapi Palace", lat: 41.0115, lng: 28.9834 },
      { key: "bazaar", title: "Grand Bazaar", lat: 41.0108, lng: 28.968 },
      { key: "galata", title: "Galata Tower", lat: 41.0256, lng: 28.9741 },
      { key: "ortakoy", title: "Ortakoy Mosque", lat: 41.047, lng: 29.027 },
    ],
    activities: [
      A(0, "14:00", "15:30", "Arrive and check in Sultanahmet", "Drop bags in the old city and walk to the Hippodrome.", "hagia"),
      A(0, "16:00", "17:30", "Hagia Sophia", "Byzantine domes, golden mosaics and centuries of layered history.", "hagia"),
      A(0, "18:30", "19:30", "Blue Mosque at sunset", "Watch the call to prayer echo across Sultanahmet square.", "blue"),
      A(0, "20:00", "21:30", "Turkish dinner in Sultanahmet", "Mezze, grilled fish and baklava in a quiet courtyard.", "blue"),
      A(1, "09:00", "11:30", "Topkapi Palace", "The Ottoman court, harem and treasury overlooking the Bosphorus.", "topkapi"),
      A(1, "12:30", "14:30", "Grand Bazaar", "Lamps, carpets, spices and a maze of covered streets.", "bazaar"),
      A(1, "16:00", "17:00", "Suleymaniye Mosque", "A calm hilltop mosque with one of the city's best views.", "bazaar"),
      A(1, "19:00", "20:30", "Whirling dervish ceremony", "A meditative Sufi performance in a historic hall.", "hagia"),
      A(2, "09:00", "10:30", "Galata Tower and Beyoglu", "Climb the tower, then walk down to Istiklal Street.", "galata"),
      A(2, "11:00", "12:30", "Istiklal Street and coffee", "Bookshops, old trams and Turkish coffee in a side alley.", "galata"),
      A(2, "14:00", "16:00", "Bosphorus ferry", "Ride between Europe and Asia with palaces and bridges on both banks.", "ortakoy"),
      A(2, "18:30", "20:00", "Ortakoy waterfront", "Kumpir, waffles and the mosque silhouetted against the bridge.", "ortakoy"),
      A(3, "09:00", "10:30", "Balat's colourful streets", "Coffee, vintage shops and painted houses on the Golden Horn.", "galata"),
      A(3, "11:30", "13:00", "Spice Bazaar", "Stock up on lokum, saffron and dried fruit before flying out.", "bazaar"),
      A(3, "14:00", "15:00", "Airport transfer", "Last simit and tea before the ride to IST.", "hagia"),
    ],
    expenses: [
      E(0, "Old city hotel", 240, ExpenseCategory.ACCOMMODATION),
      E(0, "Hagia Sophia and dinner", 55, ExpenseCategory.FOOD),
      E(1, "Topkapi Palace and bazaar", 45, ExpenseCategory.ACTIVITIES),
      E(1, "Whirling dervish tickets", 30, ExpenseCategory.ACTIVITIES),
      E(2, "Bosphorus ferry and Ortakoy", 25, ExpenseCategory.TRANSPORT),
      E(2, "Beyoglu dinner", 40, ExpenseCategory.FOOD),
      E(3, "Spice Bazaar gifts", 50, ExpenseCategory.SHOPPING),
    ],
    budget: {
      currency: "EUR",
      totalAmount: 900,
      categoryBudgets: {
        [ExpenseCategory.ACCOMMODATION]: 420,
        [ExpenseCategory.FOOD]: 180,
        [ExpenseCategory.ACTIVITIES]: 180,
        [ExpenseCategory.TRANSPORT]: 60,
        [ExpenseCategory.SHOPPING]: 60,
      },
    },
  },
  {
    title: "Kuala Lumpur & Langkawi: City Lights to Island Time",
    description:
      "The current trip: two nights in Kuala Lumpur for skyline views and street food, then three days of beaches, cable cars and island hopping in Langkawi.",
    imageUrl:
      "https://images.unsplash.com/photo-1596422846543-75c6fc197f07?auto=format&fit=crop&w=1600&q=80",
    startOffset: -2,
    durationDays: 5,
    locations: [
      { key: "klcc", title: "KLCC Park", lat: 3.1578, lng: 101.7116 },
      { key: "batu", title: "Batu Caves", lat: 3.2379, lng: 101.684 },
      { key: "theanhou", title: "Thean Hou Temple", lat: 3.1218, lng: 101.688 },
      { key: "cenang", title: "Pantai Cenang", lat: 6.293, lng: 99.85 },
      { key: "skybridge", title: "Langkawi Sky Bridge", lat: 6.386, lng: 99.662 },
      { key: "eagle", title: "Eagle Square", lat: 6.308, lng: 99.85 },
    ],
    activities: [
      A(0, "13:00", "14:30", "Arrive in KL and check in", "Stay near KLCC so the park and towers are a short walk away.", "klcc"),
      A(0, "15:00", "16:30", "KLCC Park and fountain", "A relaxed loop around the lake with the towers overhead.", "klcc"),
      A(0, "17:00", "18:00", "Petronas Towers skybridge", "Book the timed visit for sunset views over the city.", "klcc"),
      A(0, "20:00", "21:30", "Jalan Alor street food", "Satay, grilled fish, oyster omelettes and ABC shaved ice.", "klcc"),
      A(1, "08:30", "10:30", "Batu Caves", "Climb the rainbow stairs into the limestone cave temples.", "batu"),
      A(1, "11:00", "12:00", "Thean Hou Temple", "Six tiers of red pillars and rooftop views back toward the skyline.", "theanhou"),
      A(1, "13:30", "15:00", "Central Market and Petaling Street", "Local crafts, dried fruit and a quick kopitiam lunch.", "theanhou"),
      A(1, "16:00", "18:00", "Bukit Bintang shopping", "Air-conditioned malls and a stop at a local dessert shop.", "klcc"),
      A(1, "19:30", "21:00", "Dinner in Bukit Bintang", "Nasi lemak, roti canai or a steamboat dinner.", "klcc"),
      A(2, "08:00", "09:30", "Fly to Langkawi", "A short flight from KLIA to the island.", "cenang"),
      A(2, "11:00", "12:30", "Check in at Pantai Cenang", "Beachfront hotel, then a first walk along the sand.", "cenang"),
      A(2, "14:00", "16:30", "SkyCab and Sky Bridge", "Ride the cable car up Machinchang and cross the curved bridge.", "skybridge"),
      A(2, "18:30", "20:30", "Cenang night market", "Stalls of grilled seafood, mango sticky rice and local crafts.", "cenang"),
      A(3, "09:00", "13:00", "Island hopping and snorkelling", "Boat between Dayang Bunting, Beras Basah and eagle-feeding points.", "cenang"),
      A(3, "14:00", "15:00", "Eagle Square", "Photo stop at the giant reddish-brown eagle statue.", "eagle"),
      A(3, "15:30", "17:00", "Mangrove river cruise", "Glide past limestone cliffs, eagles and mangrove roots.", "eagle"),
      A(3, "19:00", "21:00", "Seafood dinner on the beach", "Grilled fish and prawns with the sound of the waves.", "cenang"),
      A(4, "09:00", "10:30", "Pantai Tengah morning", "A quieter stretch of beach for a last swim.", "cenang"),
      A(4, "11:30", "13:00", "Duty-free and local shops", "Chocolate, batik and souvenirs before the airport.", "cenang"),
      A(4, "14:00", "15:30", "Fly back to Kuala Lumpur", "Return to KL for the onward journey.", "klcc"),
    ],
    expenses: [
      E(0, "KL hotel", 720, ExpenseCategory.ACCOMMODATION),
      E(0, "Petronas skybridge", 160, ExpenseCategory.ACTIVITIES),
      E(0, "Jalan Alor dinner", 85, ExpenseCategory.FOOD),
      E(1, "Batu Caves and lunch", 45, ExpenseCategory.TRANSPORT),
      E(1, "Dinner in Bukit Bintang", 120, ExpenseCategory.FOOD),
      E(2, "Flight to Langkawi", 360, ExpenseCategory.TRANSPORT),
      E(2, "Langkawi hotel", 900, ExpenseCategory.ACCOMMODATION),
      E(2, "SkyCab and Sky Bridge", 180, ExpenseCategory.ACTIVITIES),
      E(3, "Island hopping", 240, ExpenseCategory.ACTIVITIES),
      E(3, "Seafood dinner", 180, ExpenseCategory.FOOD),
    ],
    budget: {
      currency: "MYR",
      totalAmount: 3500,
      categoryBudgets: {
        [ExpenseCategory.ACCOMMODATION]: 1800,
        [ExpenseCategory.TRANSPORT]: 700,
        [ExpenseCategory.FOOD]: 550,
        [ExpenseCategory.ACTIVITIES]: 450,
      },
    },
  },
  {
    title: "Seoul in Autumn: Palaces, Markets and Han River",
    description:
      "Five days in Seoul during autumn: palace gates and hanbok, market food, mountain views and late-night Hongdae energy.",
    imageUrl:
      "https://images.unsplash.com/photo-1517154421773-0529f29ea451?auto=format&fit=crop&w=1600&q=80",
    startOffset: 9,
    durationDays: 5,
    locations: [
      { key: "gyeongbok", title: "Gyeongbokgung Palace", lat: 37.5796, lng: 126.977 },
      { key: "bukchon", title: "Bukchon Hanok Village", lat: 37.5826, lng: 126.983 },
      { key: "myeongdong", title: "Myeongdong", lat: 37.5636, lng: 126.9834 },
      { key: "namsan", title: "N Seoul Tower", lat: 37.5512, lng: 126.9882 },
      { key: "hongdae", title: "Hongdae", lat: 37.5563, lng: 126.9236 },
      { key: "gwangjang", title: "Gwangjang Market", lat: 37.57, lng: 126.999 },
    ],
    activities: [
      A(0, "14:00", "15:30", "Arrive in Seoul and check in", "Stay in Myeongdong for easy access to shopping and subway lines.", "myeongdong"),
      A(0, "16:00", "18:00", "Myeongdong shopping streets", "Skincare shops, street snacks and a first look at the city.", "myeongdong"),
      A(0, "18:30", "20:00", "N Seoul Tower cable car", "Sunset over the skyline, then the love locks on Namsan.", "namsan"),
      A(0, "20:30", "22:00", "Korean BBQ dinner", "Samgyeopsal, banchan and a bottle of soju in Myeongdong.", "myeongdong"),
      A(1, "09:00", "11:00", "Gyeongbokgung Palace", "Watch the royal guard change and wander the palace grounds.", "gyeongbok"),
      A(1, "11:30", "13:00", "Bukchon Hanok Village", "Tiled roofs, quiet alleys and a tea house stop.", "bukchon"),
      A(1, "14:00", "15:30", "Insadong galleries", "Craft shops, calligraphy and a traditional lunch.", "bukchon"),
      A(1, "17:00", "18:30", "Cheonggyecheon stream walk", "A calm evening walk through the centre of the city.", "gwangjang"),
      A(1, "19:00", "21:00", "Gwangjang Market", "Bindaetteok, mayak gimbap and hand-cut noodles.", "gwangjang"),
      A(2, "09:00", "10:30", "Gangnam and COEX", "The sleek side of Seoul, a huge library and a coffee break.", "myeongdong"),
      A(2, "11:00", "12:30", "Bongeunsa Temple", "A peaceful temple tucked between office towers.", "myeongdong"),
      A(2, "15:00", "17:00", "Han River cruise", "See the bridges and skyline from the water.", "namsan"),
      A(2, "19:00", "21:00", "Hongdae street performances", "Buskers, vintage shops and late-night fried chicken.", "hongdae"),
      A(3, "09:00", "10:30", "Changdeokgung Palace", "The secret garden and quieter courtyards.", "gyeongbok"),
      A(3, "11:00", "12:30", "Ikseondong alleys", "Tiny cafes in renovated hanoks.", "bukchon"),
      A(3, "14:00", "16:00", "Namsan hiking trail", "Walk up through the autumn leaves instead of taking the cable car.", "namsan"),
      A(3, "18:00", "20:00", "Myeongdong farewell dinner", " fried chicken, tteokbokki and a final street-food crawl.", "myeongdong"),
      A(4, "09:00", "10:30", "Gwangjang breakfast", "Market food one more time before the airport.", "gwangjang"),
      A(4, "11:00", "12:00", "Check out and depart", "Airport express from Seoul Station.", "myeongdong"),
    ],
    expenses: [
      E(0, "Seoul hotel", 420000, ExpenseCategory.ACCOMMODATION),
      E(0, "N Seoul Tower", 22000, ExpenseCategory.ACTIVITIES),
      E(0, "Korean BBQ", 65000, ExpenseCategory.FOOD),
      E(1, "Palace tickets and hanbok", 45000, ExpenseCategory.ACTIVITIES),
      E(1, "Gwangjang market dinner", 38000, ExpenseCategory.FOOD),
      E(2, "Han River cruise", 30000, ExpenseCategory.ACTIVITIES),
      E(2, "Hongdae dinner", 52000, ExpenseCategory.FOOD),
      E(4, "Airport express", 11000, ExpenseCategory.TRANSPORT),
    ],
    budget: {
      currency: "KRW",
      totalAmount: 900000,
      categoryBudgets: {
        [ExpenseCategory.ACCOMMODATION]: 500000,
        [ExpenseCategory.FOOD]: 200000,
        [ExpenseCategory.ACTIVITIES]: 150000,
        [ExpenseCategory.TRANSPORT]: 50000,
      },
    },
  },
  {
    title: "Bali & Yogyakarta: Rice Terraces and Temple Sunrises",
    description:
      "Five days linking Bali's green interior and cliffs with Java's temple plains — rice terraces, Uluwatu sunsets, Borobudur sunrise and Prambanan.",
    imageUrl:
      "https://images.unsplash.com/photo-1537996194471-e657df975ab4?auto=format&fit=crop&w=1600&q=80",
    startOffset: 24,
    durationDays: 5,
    locations: [
      { key: "ubud", title: "Ubud Monkey Forest", lat: -8.5189, lng: 115.26 },
      { key: "tegallalang", title: "Tegallalang Rice Terrace", lat: -8.4312, lng: 115.279 },
      { key: "uluwatu", title: "Uluwatu Temple", lat: -8.8291, lng: 115.0849 },
      { key: "borobudur", title: "Borobudur Temple", lat: -7.6079, lng: 110.2038 },
      { key: "prambanan", title: "Prambanan Temple", lat: -7.752, lng: 110.4915 },
      { key: "seminyak", title: "Seminyak Beach", lat: -8.69, lng: 115.16 },
    ],
    activities: [
      A(0, "12:00", "13:30", "Arrive in Bali and transfer to Ubud", "Check in among the rice fields and settle into island time.", "ubud"),
      A(0, "14:00", "15:30", "Ubud Monkey Forest", "Walk the mossy temple paths and the forest canopy.", "ubud"),
      A(0, "16:00", "17:30", "Ubud Palace and art market", "Traditional crafts, sarongs and a first taste of babi guling or nasi campur.", "ubud"),
      A(0, "19:00", "20:30", "Balinese dance performance", "Gamelan, costumes and storytelling in a village hall.", "ubud"),
      A(1, "08:00", "10:00", "Tegallalang Rice Terrace", "Walk the terraces before the tour buses arrive.", "tegallalang"),
      A(1, "10:30", "12:00", "Tegenungan Waterfall", "A short jungle walk and a cool swim below the falls.", "tegallalang"),
      A(1, "15:00", "16:30", "Uluwatu Temple", "Clifftop views and the famous sunset kecak dance.", "uluwatu"),
      A(1, "18:00", "19:30", "Kecak fire dance", "A dramatic performance above the Indian Ocean.", "uluwatu"),
      A(2, "08:00", "10:00", "Fly to Yogyakarta", "A morning flight from Denpasar to Java.", "borobudur"),
      A(2, "11:00", "12:30", "Malioboro Street", "Batik, souvenirs and a horse-cart ride through the old centre.", "prambanan"),
      A(2, "15:00", "17:30", "Prambanan Temple", "The towering Hindu temples and sunset silhouettes.", "prambanan"),
      A(2, "19:00", "20:30", "Ramayana ballet", "The epic story performed under the stars near Prambanan.", "prambanan"),
      A(3, "08:00", "10:30", "Borobudur sunrise", "Watch the mist lift over the stupas and the volcano horizon.", "borobudur"),
      A(3, "11:00", "13:00", "Merapi volcano jeep", "A bumpy ride through the lava fields and village viewpoints.", "borobudur"),
      A(3, "14:30", "16:00", "Tamansari Water Castle", "The old royal baths and underground passages.", "prambanan"),
      A(3, "18:00", "20:00", "Malioboro night market", "Gudeg, satay and live music on the street.", "prambanan"),
      A(4, "09:00", "10:30", "Fly back to Bali", "Return to Bali for a final beach stop.", "seminyak"),
      A(4, "12:00", "14:00", "Seminyak Beach", "Lunch, a swim and a last sunset walk before the airport.", "seminyak"),
      A(4, "16:00", "17:00", "Airport transfer", "Head to Ngurah Rai for the flight home.", "seminyak"),
    ],
    expenses: [
      E(0, "Ubud villa", 1800000, ExpenseCategory.ACCOMMODATION),
      E(0, "Monkey Forest and dance", 250000, ExpenseCategory.ACTIVITIES),
      E(1, "Rice terrace and waterfall", 300000, ExpenseCategory.ACTIVITIES),
      E(1, "Uluwatu and kecak", 350000, ExpenseCategory.ACTIVITIES),
      E(2, "Flight to Yogyakarta", 950000, ExpenseCategory.TRANSPORT),
      E(2, "Yogyakarta hotel", 900000, ExpenseCategory.ACCOMMODATION),
      E(3, "Borobudur sunrise", 450000, ExpenseCategory.ACTIVITIES),
      E(4, "Seminyak lunch and airport", 400000, ExpenseCategory.FOOD),
    ],
    budget: {
      currency: "IDR",
      totalAmount: 8000000,
      categoryBudgets: {
        [ExpenseCategory.ACCOMMODATION]: 3000000,
        [ExpenseCategory.TRANSPORT]: 1800000,
        [ExpenseCategory.ACTIVITIES]: 1800000,
        [ExpenseCategory.FOOD]: 1400000,
      },
    },
  },
  {
    title: "Hanoi & Ha Long Bay: Old Quarter to Limestone Karsts",
    description:
      "Four days in northern Vietnam: motorbike-filled streets, egg coffee and a night on a boat among the limestone islands of Ha Long Bay.",
    imageUrl:
      "https://images.unsplash.com/photo-1528127269322-539801943592?auto=format&fit=crop&w=1600&q=80",
    startOffset: 43,
    durationDays: 4,
    locations: [
      { key: "oldquarter", title: "Hanoi Old Quarter", lat: 21.034, lng: 105.85 },
      { key: "hoankiem", title: "Hoan Kiem Lake", lat: 21.0287, lng: 105.8524 },
      { key: "halong", title: "Ha Long Bay", lat: 20.9101, lng: 107.1839 },
      { key: "ninhbinh", title: "Ninh Binh", lat: 20.2506, lng: 105.9745 },
      { key: "trainstreet", title: "Hanoi Train Street", lat: 21.03, lng: 105.84 },
    ],
    activities: [
      A(0, "13:00", "14:30", "Arrive in Hanoi and check in", "Stay in the Old Quarter within walking distance of the lake.", "oldquarter"),
      A(0, "15:00", "16:30", "Hoan Kiem Lake and Ngoc Son Temple", "The red bridge, the lake and a first egg coffee.", "hoankiem"),
      A(0, "17:00", "18:00", "Water puppet theatre", "A traditional performance on a waist-deep stage.", "hoankiem"),
      A(0, "19:00", "21:00", "Old Quarter street food", "Pho, bun cha, banh mi and grilled skewers.", "oldquarter"),
      A(1, "08:00", "11:00", "Drive to Ha Long Bay", "Watch the city give way to rice fields and karsts.", "halong"),
      A(1, "12:00", "14:00", "Board the overnight cruise", "Lunch on deck as the boat slips between the islands.", "halong"),
      A(1, "15:00", "17:00", "Sung Sot Cave and kayaking", "Climb through the cave, then paddle around the limestone cliffs.", "halong"),
      A(1, "19:00", "21:00", "Sunset and dinner on the bay", "Seafood dinner and night fishing or stargazing on deck.", "halong"),
      A(2, "08:00", "09:30", "Tai chi and sunrise on deck", "A slow morning among the karsts before returning to Hanoi.", "halong"),
      A(2, "14:00", "15:30", "Train Street and cafe", "Watch the train squeeze past the houses from a safe cafe.", "trainstreet"),
      A(2, "16:00", "17:30", "Dong Xuan Market", "Local goods, dried fruit and a chaotic slice of Hanoi life.", "oldquarter"),
      A(2, "18:30", "21:00", "Weekend night market", "Street food, crafts and live music around the Old Quarter.", "oldquarter"),
      A(3, "08:00", "10:00", "Drive to Ninh Binh", "Head south to the limestone valleys and rice paddies.", "ninhbinh"),
      A(3, "10:30", "12:30", "Tam Coc boat ride", "A rowboat through caves and rice fields, often rowed by foot.", "ninhbinh"),
      A(3, "13:00", "14:30", "Hoa Lu ancient capital", "Temple ruins and the old royal city gates.", "ninhbinh"),
      A(3, "15:00", "16:30", "Mua Cave viewpoint", "Climb the stone steps for a panorama over the valley.", "ninhbinh"),
      A(3, "17:00", "18:30", "Return to Hanoi and depart", "Back to the city for the evening flight.", "oldquarter"),
    ],
    expenses: [
      E(0, "Hanoi hotel", 1600000, ExpenseCategory.ACCOMMODATION),
      E(0, "Street food and puppet show", 450000, ExpenseCategory.FOOD),
      E(1, "Ha Long cruise", 3200000, ExpenseCategory.ACTIVITIES),
      E(2, "Train Street coffee and market", 250000, ExpenseCategory.FOOD),
      E(3, "Ninh Binh day tour", 950000, ExpenseCategory.ACTIVITIES),
      E(3, "Airport transfer", 350000, ExpenseCategory.TRANSPORT),
    ],
    budget: {
      currency: "VND",
      totalAmount: 6000000,
      categoryBudgets: {
        [ExpenseCategory.ACCOMMODATION]: 1800000,
        [ExpenseCategory.TRANSPORT]: 1200000,
        [ExpenseCategory.FOOD]: 1000000,
        [ExpenseCategory.ACTIVITIES]: 2000000,
      },
    },
  },
  {
    title: "Dubai & Abu Dhabi: Skyscrapers to Desert Dunes",
    description:
      "Four days between futuristic skylines and the quiet grandeur of Abu Dhabi's mosques and museums, with a desert safari in between.",
    imageUrl:
      "https://images.unsplash.com/photo-1512453979798-5ea266f8880c?auto=format&fit=crop&w=1600&q=80",
    startOffset: 57,
    durationDays: 4,
    locations: [
      { key: "burj", title: "Burj Khalifa", lat: 25.1972, lng: 55.2744 },
      { key: "dubaimall", title: "Dubai Mall", lat: 25.1985, lng: 55.2796 },
      { key: "palm", title: "Palm Jumeirah", lat: 25.1124, lng: 55.139 },
      { key: "mosque", title: "Sheikh Zayed Grand Mosque", lat: 24.4129, lng: 54.475 },
      { key: "louvre", title: "Louvre Abu Dhabi", lat: 24.5337, lng: 54.398 },
      { key: "desert", title: "Dubai Desert Conservation Reserve", lat: 24.8, lng: 55.5 },
    ],
    activities: [
      A(0, "13:00", "14:30", "Arrive in Dubai and check in", "Stay downtown within walking distance of the mall and fountains.", "dubaimall"),
      A(0, "16:00", "18:00", "Dubai Mall and aquarium", "Browse the shops, watch the fountain show and see the giant aquarium.", "dubaimall"),
      A(0, "18:30", "19:00", "Dubai Fountain", "The choreographed water show at the base of Burj Khalifa.", "dubaimall"),
      A(0, "20:00", "21:30", "Burj Khalifa At The Top", "Night views over the illuminated city and desert edge.", "burj"),
      A(1, "09:00", "11:00", "Old Dubai and the souks", "Gold, spices and textiles around Deira and Bur Dubai.", "dubaimall"),
      A(1, "11:30", "12:30", "Abra ride across the creek", "A one-dirham wooden boat crossing between the souks.", "dubaimall"),
      A(1, "15:00", "20:00", "Desert safari", "Dune bashing, camel ride, henna and a BBQ dinner under the stars.", "desert"),
      A(1, "20:00", "21:30", "Camp dinner and stargazing", "Grilled meats, Arabic coffee and a quiet desert sky.", "desert"),
      A(2, "08:00", "10:00", "Drive to Abu Dhabi", "A smooth highway run past the port and mangroves.", "mosque"),
      A(2, "10:00", "12:00", "Sheikh Zayed Grand Mosque", "White marble, floral inlays and the world's largest hand-knotted carpet.", "mosque"),
      A(2, "13:00", "15:00", "Louvre Abu Dhabi", "Art and artefacts under the famous 'rain of light' dome.", "louvre"),
      A(2, "17:00", "18:30", "Abu Dhabi Corniche", "A sunset walk along the waterfront before returning to Dubai.", "louvre"),
      A(3, "09:00", "10:30", "Palm Jumeirah and The View", "See the artificial island from above, then drive the crescent.", "palm"),
      A(3, "11:00", "13:00", "Beach morning at Jumeirah", "A last swim and brunch by the sea.", "palm"),
      A(3, "14:00", "15:00", "Airport transfer", "Head to DXB with time for duty-free.", "dubaimall"),
    ],
    expenses: [
      E(0, "Downtown hotel", 2200, ExpenseCategory.ACCOMMODATION),
      E(0, "Burj Khalifa tickets", 650, ExpenseCategory.ACTIVITIES),
      E(1, "Desert safari", 900, ExpenseCategory.ACTIVITIES),
      E(2, "Abu Dhabi day trip", 500, ExpenseCategory.TRANSPORT),
      E(2, "Louvre Abu Dhabi", 250, ExpenseCategory.ACTIVITIES),
      E(3, "Beach brunch", 300, ExpenseCategory.FOOD),
    ],
    budget: {
      currency: "AED",
      totalAmount: 3500,
      categoryBudgets: {
        [ExpenseCategory.ACCOMMODATION]: 2400,
        [ExpenseCategory.ACTIVITIES]: 1200,
        [ExpenseCategory.TRANSPORT]: 400,
        [ExpenseCategory.FOOD]: 500,
      },
    },
  },
  {
    title: "Umrah Journey: Makkah & Madinah",
    description:
      "A quiet five-day Umrah trip centred on the Haram and Masjid an-Nabawi, with space for prayer, reflection and the historic sites around both cities.",
    imageUrl:
      "https://images.unsplash.com/photo-1591604129939-f1efa4d9f7fa?auto=format&fit=crop&w=1600&q=80",
    startOffset: 76,
    durationDays: 5,
    locations: [
      { key: "haram", title: "Masjid al-Haram", lat: 21.4225, lng: 39.8262 },
      { key: "safa", title: "Safa & Marwa", lat: 21.4227, lng: 39.827 },
      { key: "nabawi", title: "Masjid an-Nabawi", lat: 24.4672, lng: 39.6111 },
      { key: "quba", title: "Quba Mosque", lat: 24.439, lng: 39.617 },
      { key: "uhud", title: "Mount Uhud", lat: 24.506, lng: 39.613 },
      { key: "qiblatain", title: "Masjid al-Qiblatain", lat: 24.484, lng: 39.594 },
    ],
    activities: [
      A(0, "14:00", "16:00", "Arrive in Makkah and check in", "Rest, change into ihram if needed and prepare for Umrah.", "haram"),
      A(0, "17:00", "19:00", "Perform Umrah", "Tawaf, Sa'i and a quiet moment in the Haram.", "haram"),
      A(0, "20:00", "21:00", "Dinner near the Haram", "Simple local food and an early night before Fajr.", "haram"),
      A(1, "05:00", "06:30", "Fajr at Masjid al-Haram", "Pray in the courtyard as the mosque fills before sunrise.", "haram"),
      A(1, "08:00", "10:00", "Safa and Marwa", "Walk the path of Sa'i and reflect on the history of Hajar.", "safa"),
      A(1, "11:00", "13:00", "Makkah museum and library", "Learn about the city's history and the architecture of the Haram.", "haram"),
      A(1, "16:00", "18:00", "Haram prayers and dhikr", "Spend the afternoon between prayers inside the mosque.", "haram"),
      A(1, "20:00", "21:00", "Light dinner and rest", "Prepare for the journey to Madinah.", "haram"),
      A(2, "08:00", "12:00", "Travel to Madinah", "Take the Haramain train or a comfortable coach north.", "nabawi"),
      A(2, "13:00", "14:30", "Check in and rest", "Stay within walking distance of Masjid an-Nabawi.", "nabawi"),
      A(2, "16:00", "18:00", "Masjid an-Nabawi", "Pray in the Rawdah if possible and send salawat.", "nabawi"),
      A(2, "19:00", "20:30", "Quba Mosque", "Visit the first mosque built in Madinah.", "quba"),
      A(3, "05:00", "06:30", "Fajr at Masjid an-Nabawi", "A quiet morning in the Prophet's Mosque.", "nabawi"),
      A(3, "08:00", "10:00", "Mount Uhud", "Reflect at the site of the Battle of Uhud and the martyrs' graves.", "uhud"),
      A(3, "11:00", "12:30", "Masjid al-Qiblatain", "Visit the mosque of the two qiblahs.", "qiblatain"),
      A(3, "16:00", "18:00", "Nabawi prayers", "Spend the afternoon in the mosque and surrounding courtyards.", "nabawi"),
      A(3, "19:30", "21:00", "Madinah dates and gifts", "Buy Ajwa dates and simple gifts for family.", "nabawi"),
      A(4, "05:00", "07:00", "Farewell prayers in Madinah", "A final Fajr and quiet time before departure.", "nabawi"),
      A(4, "09:00", "11:00", "Travel to the airport", "Leave for the airport with time for check-in.", "nabawi"),
    ],
    expenses: [
      E(0, "Makkah hotel", 1600, ExpenseCategory.ACCOMMODATION),
      E(0, "Umrah transport and meals", 300, ExpenseCategory.TRANSPORT),
      E(2, "Haramain train to Madinah", 450, ExpenseCategory.TRANSPORT),
      E(2, "Madinah hotel", 1200, ExpenseCategory.ACCOMMODATION),
      E(3, "Uhud and Qiblatain transport", 200, ExpenseCategory.TRANSPORT),
      E(3, "Ajwa dates and gifts", 350, ExpenseCategory.SHOPPING),
    ],
    budget: {
      currency: "SAR",
      totalAmount: 5000,
      categoryBudgets: {
        [ExpenseCategory.ACCOMMODATION]: 3200,
        [ExpenseCategory.TRANSPORT]: 1200,
        [ExpenseCategory.FOOD]: 400,
        [ExpenseCategory.SHOPPING]: 400,
      },
    },
  },
  {
    title: "Osaka & Nara: Street Food and Deer Parks",
    description:
      "Four days in Kansai: Osaka's food streets and neon, a castle morning, then a day among the deer and great Buddha of Nara.",
    imageUrl:
      "https://images.unsplash.com/photo-1528360983277-13d401cdc186?auto=format&fit=crop&w=1600&q=80",
    startOffset: 99,
    durationDays: 4,
    locations: [
      { key: "dotonbori", title: "Dotonbori", lat: 34.6687, lng: 135.5013 },
      { key: "castle", title: "Osaka Castle", lat: 34.6873, lng: 135.5262 },
      { key: "umeda", title: "Umeda Sky Building", lat: 34.7055, lng: 135.49 },
      { key: "narapark", title: "Nara Park", lat: 34.6851, lng: 135.843 },
      { key: "todaiji", title: "Todai-ji Temple", lat: 34.6889, lng: 135.8398 },
    ],
    activities: [
      A(0, "13:00", "14:30", "Arrive in Osaka and check in", "Stay in Namba, steps from Dotonbori's food streets.", "dotonbori"),
      A(0, "15:00", "17:00", "Dotonbori and Shinsaibashi", "Takoyaki, okonomiyaki and the Glico running man.", "dotonbori"),
      A(0, "17:30", "19:00", "Umeda Sky Building", "Sunset from the floating garden observatory.", "umeda"),
      A(0, "20:00", "21:30", "Kushikatsu dinner", "Deep-fried skewers and cold beer in Shinsekai.", "dotonbori"),
      A(1, "09:00", "11:00", "Osaka Castle", "The keep, moat and park — especially good in spring.", "castle"),
      A(1, "12:00", "13:30", "Kuromon Ichiba Market", "Seafood, wagyu skewers and fresh fruit.", "dotonbori"),
      A(1, "15:00", "17:00", "Shinsekai and Spa World", "Retro arcades, kushikatsu and an afternoon onsen.", "dotonbori"),
      A(1, "19:00", "21:00", "Namba food crawl", "Okonomiyaki, yakisoba and a final Dotonbori walk.", "dotonbori"),
      A(2, "08:00", "09:30", "Train to Nara", "A quick ride into the deer park and old capital.", "narapark"),
      A(2, "10:00", "12:00", "Nara Park and deer", "Feed the bowing deer and walk toward Todai-ji.", "narapark"),
      A(2, "12:30", "14:00", "Todai-ji Temple", "The Great Buddha and the enormous wooden hall.", "todaiji"),
      A(2, "14:30", "16:00", "Kasuga Taisha", "Lantern-lined paths through the forest.", "narapark"),
      A(2, "16:30", "17:30", "Nakatanidou mochi", "Watch the famous fast mochi pounding and try it fresh.", "narapark"),
      A(3, "09:00", "10:30", "Kuromon breakfast", "A final market breakfast before checking out.", "dotonbori"),
      A(3, "11:00", "12:30", "Shinsaibashi shopping", "Souvenirs and snacks before the airport.", "dotonbori"),
      A(3, "14:00", "15:00", "Airport transfer", "Head to KIX for the flight home.", "dotonbori"),
    ],
    expenses: [
      E(0, "Namba hotel", 32000, ExpenseCategory.ACCOMMODATION),
      E(0, "Dotonbori food crawl", 6500, ExpenseCategory.FOOD),
      E(0, "Umeda Sky tickets", 3000, ExpenseCategory.ACTIVITIES),
      E(1, "Osaka Castle and market", 4800, ExpenseCategory.ACTIVITIES),
      E(2, "Nara train and temples", 3200, ExpenseCategory.TRANSPORT),
      E(2, "Nara lunch and mochi", 2800, ExpenseCategory.FOOD),
      E(3, "Airport express", 1500, ExpenseCategory.TRANSPORT),
    ],
    budget: {
      currency: "JPY",
      totalAmount: 100000,
      categoryBudgets: {
        [ExpenseCategory.ACCOMMODATION]: 45000,
        [ExpenseCategory.FOOD]: 22000,
        [ExpenseCategory.ACTIVITIES]: 18000,
        [ExpenseCategory.TRANSPORT]: 15000,
      },
    },
  },
];

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function at(dateKeyValue: string, time: string) {
  return new Date(`${dateKeyValue}T${time}:00+08:00`);
}

async function main() {
  const admin = await prisma.user.findUnique({
    where: { email: "admin123@travel.com" },
    select: { id: true, email: true, name: true },
  });

  if (!admin) {
    throw new Error("Admin account admin123@travel.com was not found.");
  }

  const now = new Date();
  const today = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()),
  );

  const titles = demoTrips.map((trip) => trip.title);
  const removed = await prisma.trip.deleteMany({
    where: { userId: admin.id, title: { in: titles } },
  });
  if (removed.count > 0) {
    console.log(`Removed ${removed.count} existing demo trip(s).`);
  }

  for (const [index, trip] of demoTrips.entries()) {
    if (trip.durationDays < 1) {
      throw new Error(`Trip ${trip.title} has an invalid duration.`);
    }

    for (const activity of trip.activities) {
      if (activity.day < 0 || activity.day >= trip.durationDays) {
        throw new Error(
          `Activity "${activity.title}" is outside the dates of ${trip.title}.`,
        );
      }
    }

    const startDate = addDays(today, trip.startOffset);
    const endDate = addDays(startDate, trip.durationDays - 1);
    const startKey = dateKey(startDate);
    const endKey = dateKey(endDate);
    const locationMap = new Map(
      trip.locations.map((location) => [location.key, location]),
    );

    const activities = [...trip.activities]
      .sort((left, right) => {
        if (left.day !== right.day) return left.day - right.day;
        return left.start.localeCompare(right.start);
      })
      .map((activity, order) => {
        const location = activity.location
          ? locationMap.get(activity.location)
          : undefined;
        if (activity.location && !location) {
          throw new Error(
            `Missing location key "${activity.location}" on ${trip.title}.`,
          );
        }

        const dayKey = dateKey(addDays(startDate, activity.day));
        return {
          title: activity.title,
          description: activity.description ?? null,
          address: location?.title ?? activity.address ?? null,
          latitude: location?.lat ?? null,
          longitude: location?.lng ?? null,
          startTime: at(dayKey, activity.start),
          endTime: at(dayKey, activity.end),
          order,
        };
      });

    const expenses = trip.expenses.map((expense) => {
      const dayKey = dateKey(addDays(startDate, expense.day));
      return {
        title: expense.title,
        amount: expense.amount,
        currency: trip.budget.currency,
        category: expense.category,
        expenseDate: at(dayKey, "12:00"),
        notes: expense.notes ?? null,
      };
    });

    const created = await prisma.trip.create({
      data: {
        title: trip.title,
        description: trip.description,
        imageUrl: trip.imageUrl,
        startDate,
        endDate,
        destinationCity: trip.locations[0]?.title ?? null,
        destinationLat: trip.locations[0]?.lat ?? null,
        destinationLng: trip.locations[0]?.lng ?? null,
        userId: admin.id,
        members: { create: { userId: admin.id, role: "OWNER" } },
        locations: {
          create: trip.locations.map((location, order) => ({
            locationTitle: location.title,
            latitude: location.lat,
            longitude: location.lng,
            order,
          })),
        },
        activities: {
          create: activities,
        },
        expenses: {
          create: expenses,
        },
        budget: {
          create: {
            currency: trip.budget.currency,
            totalAmount: trip.budget.totalAmount,
            categoryBudgets: trip.budget.categoryBudgets,
          },
        },
      },
      select: {
        id: true,
        title: true,
        startDate: true,
        endDate: true,
        _count: { select: { locations: true, activities: true, expenses: true } },
      },
    });

    const kind =
      trip.startOffset < 0 && trip.startOffset + trip.durationDays - 1 < 0
        ? "past"
        : trip.startOffset <= 0 && trip.startOffset + trip.durationDays - 1 >= 0
          ? "current"
          : "upcoming";

    console.log(
      `${index + 1}. [${kind}] ${created.title} · ${startKey} → ${endKey} · ${created._count.locations} locations, ${created._count.activities} activities, ${created._count.expenses} expenses`,
    );
  }

  console.log(`\nCreated ${demoTrips.length} demo trips for ${admin.email}.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
