/**
 * University Configuration - Ghani University
 * 
 * Centralized source of truth for institute information, branding, grading scales,
 * and academic rules. Read by every page, the transcript, and the admit card.
 */

module.exports = {
  name: 'Ghani University',
  shortName: 'GU',
  portalTitle: 'Ghani University Portal',
  city: 'Sheikhupura, Pakistan',
  address: 'Sheikhupura Campus, Punjab, Pakistan',
  phone: '+92 56 3781200 / +92 56 3781201',
  email: 'registrar@gu.edu.pk | info@gu.edu.pk',
  website: 'https://ghani-university-portal.vercel.app',
  tagline: 'Excellence in Education & Innovation',
  
  // Institute structure
  faculties: [
    'Faculty of Computing & Information Technology',
    'Faculty of Engineering & Technology',
    'Faculty of Islamic Studies & Humanities',
    'Faculty of Management Sciences'
  ],

  departments: [
    'Department of Computer Science',
    'Department of Software Engineering',
    'Department of Electrical Engineering',
    'Department of Islamic Studies & Ethics',
    'Department of Business Administration'
  ],

  programs: [
    {
      code: 'BSCS',
      name: 'Bachelor of Science in Computer Science',
      degreeTitle: 'Bachelor of Science in Computer Science',
      totalCreditHours: 130,
      totalSemesters: 8
    },
    {
      code: 'BSSE',
      name: 'Bachelor of Science in Software Engineering',
      degreeTitle: 'Bachelor of Science in Software Engineering',
      totalCreditHours: 132,
      totalSemesters: 8
    },
    {
      code: 'BSEE',
      name: 'Bachelor of Science in Electrical Engineering',
      degreeTitle: 'Bachelor of Science in Electrical Engineering',
      totalCreditHours: 136,
      totalSemesters: 8
    },
    {
      code: 'BBA',
      name: 'Bachelor of Business Administration',
      degreeTitle: 'Bachelor of Business Administration',
      totalCreditHours: 126,
      totalSemesters: 8
    }
  ],

  // Academic grading policy (as specified in guidelines)
  // Grade points: A=4.00, A-=3.67, B+=3.33, B=3.00, B-=2.67, C+=2.33, C=2.00, C-=1.67, D=1.00, F=0.00
  gradingScale: [
    { grade: 'A',  gradePoint: 4.00, minMarks: 85, maxMarks: 100, description: 'Outstanding' },
    { grade: 'A-', gradePoint: 3.67, minMarks: 80, maxMarks: 84.99, description: 'Excellent' },
    { grade: 'B+', gradePoint: 3.33, minMarks: 75, maxMarks: 79.99, description: 'Very Good' },
    { grade: 'B',  gradePoint: 3.00, minMarks: 70, maxMarks: 74.99, description: 'Good' },
    { grade: 'B-', gradePoint: 2.67, minMarks: 65, maxMarks: 69.99, description: 'Above Average' },
    { grade: 'C+', gradePoint: 2.33, minMarks: 61, maxMarks: 64.99, description: 'Average' },
    { grade: 'C',  gradePoint: 2.00, minMarks: 58, maxMarks: 60.99, description: 'Satisfactory' },
    { grade: 'C-', gradePoint: 1.67, minMarks: 55, maxMarks: 57.99, description: 'Pass' },
    { grade: 'D',  gradePoint: 1.00, minMarks: 50, maxMarks: 54.99, description: 'Low Pass' },
    { grade: 'F',  gradePoint: 0.00, minMarks: 0,  maxMarks: 49.99, description: 'Fail' }
  ],

  // Attendance policy
  minimumAttendance: 75, // in percent

  // Optional student login extra verification (configurable, OFF by default)
  optionalLoginVerification: {
    enabled: false, // Set to true to require extra verification on login
    field: 'dob',   // 'dob' (date of birth YYYY-MM-DD) or 'pin' (4-digit security PIN)
    label: 'Date of Birth (YYYY-MM-DD)'
  },

  // Official Branding Colors Extracted Directly from Crest Logo (logo.png):
  // Primary Quartered Field — Deep Crest Navy #1B2C46 (#081A37 shadow)
  // Secondary Quartered Field — Imperial Crest Maroon #621E2B (#5B1627 shadow)
  // Shield Trim, Torch & "GU" — Heritage Crest Gold #E6B956 (#E8C676 bright / #9A6C12 light ink)
  // Open Book & Ribbon — Pure Crisp White #FFFFFF / Warm Ivory #F7F6F3
  colors: {
    primary: '#1B2C46',         // Deep Crest Navy
    secondary: '#621E2B',       // Imperial Crest Maroon / Burgundy
    maroon: '#621E2B',
    gold: '#E6B956',            // Heritage Crest Gold
    goldHighlight: '#E8C676',   // Torch Shimmer Gold
    goldInk: '#9A6C12',         // Burnished Light-Mode Ink Gold
    background: '#F7F6F3',      // Crisp Warm Ivory Canvas
    surface: '#FFFFFF',         // Pure White Card Surface
    text: '#1B2C46',            // Deep Crest Navy Ink
    border: '#D6DAE3',          // Silver-Slate Border
    red: '#C4161C',             // Warnings and critical actions
    darkBg: '#081222',          // Midnight Crest Navy
    darkCard: '#0E1A2D',        // Deep Navy Card Surface
    // Compatibility aliases:
    navy: '#1B2C46',
    blue: '#621E2B',
    skyBlue: '#E6B956',
    softSky: '#E6E6E9',
    white: '#FFFFFF',
    lightBg: '#F7F6F3',
    charcoal: '#1B2C46'
  },

  // Logo configuration
  logo: {
    path: '/images/logo.png',
    placeholderText: 'GTIU'
  }
};

