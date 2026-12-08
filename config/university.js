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

  // Official Branding Colors Extracted Directly from Logo (logo.png):
  // Primary — Royal Logo Navy #003050
  // Secondary Accent Navy #0B4A78
  // Metallic Logo Gold #C89028 (Dark Highlight #E8C068 / Light Ink #B88010)
  // Background #F5F8FC
  // Cards / Surfaces #FFFFFF
  // Text / Headings #003050
  // Borders / Soft Ice Navy #D4E0EE
  colors: {
    primary: '#003050',         // Royal Logo Navy
    secondary: '#0B4A78',       // Sapphire Navy
    gold: '#C89028',            // Metallic Logo Gold
    goldHighlight: '#E8C068',   // Tassel Highlight Gold
    goldInk: '#B88010',         // Burnished Light-Mode Gold
    background: '#F5F8FC',      // Crisp Ice-White Canvas
    surface: '#FFFFFF',         // Pure White Card Surface
    text: '#003050',            // Primary Logo Ink Navy
    border: '#D4E0EE',          // Soft Ice-Navy Border
    red: '#C4161C',             // Warnings and critical actions
    darkBg: '#04101E',          // Midnight Logo Navy
    darkCard: '#081D34',        // Oxford Navy Surface
    // Compatibility aliases:
    navy: '#003050',
    blue: '#0B4A78',
    skyBlue: '#E8C068',
    softSky: '#DBE6F2',
    white: '#FFFFFF',
    lightBg: '#F5F8FC',
    charcoal: '#003050'
  },

  // Logo configuration
  logo: {
    path: '/images/logo.png',
    placeholderText: 'GTIU'
  }
};

