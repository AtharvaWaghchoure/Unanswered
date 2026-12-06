/**
 * Sample support desk for "Ledgerly", a fictional payroll product.
 *
 * The loader writes this into a real Jira Service Management project and
 * Confluence spaces through the same APIs a real desk uses, and the scan then
 * analyses it like any other data. It exists so that an empty trial site has
 * something to analyse; it is never mixed into analysis of real requests,
 * and "Remove sample data" deletes everything it created.
 *
 * Placeholders in replies are filled in at load time:
 *   {{article:<slug>}}  URL of a sample knowledge-base article
 *   {{internal:<slug>}} URL of a sample internal page
 */

export interface SampleRequest {
  summary: string;
  description: string;
  reply: string;
}

export type SamplePhase = 'beforeArticles' | 'afterArticles';

export interface SampleTopic {
  slug: string;
  /** What the analysis should conclude; used by tests and by the guided tour text. */
  expected: 'missing' | 'hidden' | 'failing' | 'covered' | 'noise';
  /** Requests created before the sample articles exist, or after. */
  phase: SamplePhase;
  requests: SampleRequest[];
}

export interface SamplePage {
  slug: string;
  title: string;
  /** Confluence storage format. */
  body: string;
  /** Knowledge-base article customers can find, or an internal page agents use. */
  kind: 'article' | 'internal';
}

export const SAMPLE_LABEL = 'unanswered-sample';

export const SAMPLE_PAGES: SamplePage[] = [
  {
    slug: '2fa',
    kind: 'article',
    title: 'Reset two-factor authentication on your Ledgerly account',
    body:
      '<p>If you replaced or lost the phone you use for two-factor authentication (2FA), an account owner can reset it for you.</p>' +
      '<h2>If you are an account owner</h2><ol><li>Go to <strong>Settings &gt; Team &gt; Members</strong>.</li>' +
      '<li>Select the person and choose <strong>Reset two-factor authentication</strong>.</li>' +
      '<li>They will be asked to enrol a new device the next time they sign in.</li></ol>' +
      '<h2>If you are the only account owner</h2><p>Contact support from the email address on the account. We will verify your identity before resetting 2FA.</p>',
  },
  {
    slug: 'new-employee',
    kind: 'article',
    title: 'Add a new employee to payroll',
    body:
      '<p>New employees must be added before the payroll cutoff to be paid in the next run.</p>' +
      '<ol><li>Open <strong>People &gt; Add employee</strong>.</li><li>Enter their legal name, start date, salary and tax details.</li>' +
      '<li>Send the self-onboarding invite so they can add their own bank account.</li>' +
      '<li>Check the employee appears under <strong>Next pay run</strong>.</li></ol>',
  },
  {
    slug: 'tax-forms-internal',
    kind: 'internal',
    title: 'Year-end tax forms: reissue and correction procedure (support team only)',
    body:
      '<p>Use this when a customer says a W-2, 1099 or P60 year-end tax form is missing, wrong or needs to be reissued.</p>' +
      '<ol><li>Check the employee record has a current home address and tax ID.</li>' +
      '<li>In the admin console open <strong>Filings &gt; Year-end forms</strong> and choose <strong>Regenerate</strong> for the employee.</li>' +
      '<li>If the form was already filed, create a corrected form (W-2c) instead of regenerating.</li>' +
      '<li>Tell the customer the reissued form appears under <strong>Documents &gt; Tax forms</strong> within 24 hours.</li></ol>',
  },
];

export const SAMPLE_TOPICS: SampleTopic[] = [
  {
    slug: 'payslip-pdf',
    expected: 'missing',
    phase: 'afterArticles',
    requests: [
      {
        summary: 'Payslip PDF download is blank',
        description: 'Hi, when I click download on my March payslip the PDF opens but the page is completely blank. Tried twice.',
        reply: 'Thanks for reporting this. Blank payslip PDFs happen when the browser blocks the pop-up viewer. Please allow pop-ups for app.ledgerly.com, or right-click Download and choose Save link as. The file itself is fine.',
      },
      {
        summary: "Can't download payslips as PDF",
        description: 'Our employees say the payslip PDF download button does nothing. Is the payslip download broken?',
        reply: 'The download is working; the browser is blocking it. Ask them to allow pop-ups for app.ledgerly.com or use Save link as on the Download button.',
      },
      {
        summary: 'Payslip download shows empty page in Chrome',
        description: 'Employee opened the payslip in Chrome and got an empty white page instead of the PDF.',
        reply: 'Chrome blocks the PDF viewer pop-up by default. Allowing pop-ups for app.ledgerly.com fixes the empty page, or the employee can save the PDF with Save link as.',
      },
      {
        summary: 'PDF payslip not downloading on mobile',
        description: 'On my phone the payslip PDF does not download at all. Is there an app?',
        reply: 'On mobile, tap and hold Download and choose Download link. In-app viewing on phones is not supported yet; the saved PDF opens in your files app.',
      },
      {
        summary: 'Blank payslip when downloading PDF',
        description: 'Several of our staff get a blank payslip when they download the PDF from the portal.',
        reply: 'This is the browser pop-up blocker. Allow pop-ups for app.ledgerly.com and the payslip PDF will display.',
      },
      {
        summary: 'Payslip PDF opens blank page',
        description: 'Downloading last month payslip opens a blank page, the PDF never loads.',
        reply: 'Please allow pop-ups for app.ledgerly.com or use right-click Save link as. The blank page is the blocked PDF viewer.',
      },
      {
        summary: 'Employees unable to download payslip PDFs',
        description: 'Since this week nobody in finance can download payslip PDFs, they just see a blank tab.',
        reply: 'A browser update tightened pop-up blocking. Allow pop-ups for app.ledgerly.com; the payslip PDFs are generated correctly.',
      },
    ],
  },
  {
    slug: 'bank-details',
    expected: 'missing',
    phase: 'afterArticles',
    requests: [
      {
        summary: 'Change employee bank details after payroll cutoff',
        description: 'An employee gave us new bank details but payroll cutoff was yesterday. Can we still change the bank account for this run?',
        reply: 'After cutoff the payment file has already been sent to the bank, so the new bank details apply from the next pay run. If the old account is closed the payment will bounce back to you and you can pay it manually.',
      },
      {
        summary: 'Update bank account details for employee',
        description: 'How do I update an employee bank account? They changed banks and want salary paid to the new account.',
        reply: 'Open the employee, go to Payment details and edit the bank account. Changes made before cutoff apply to this run; after cutoff they apply to the next pay run.',
      },
      {
        summary: 'Wrong bank account details entered, payroll already run',
        description: 'We entered the wrong bank details for a new hire and the payroll has already been processed after the cutoff.',
        reply: 'Once payroll is processed we cannot recall the payment. If the bank rejects it, the money returns to your funding account in 3 to 5 days. We can also run an off-cycle payment to the correct bank account once the details are fixed.',
      },
      {
        summary: 'Employee changed bank, salary went to old account',
        description: 'Employee updated bank details after cutoff and the salary still went to the old bank account. What now?',
        reply: 'Changes after cutoff only apply to the next pay run. If the old account is still open the employee keeps the money there; if it is closed the bank returns the payment and you can send an off-cycle payment.',
      },
      {
        summary: 'Edit bank details after cutoff',
        description: 'Is there any way to edit bank details after the payroll cutoff for this month?',
        reply: 'Not for this run, because the payment file is already with the bank. Edit the bank details now and they will be used from the next pay run.',
      },
      {
        summary: 'Bank account change missed payroll cutoff',
        description: 'Our employee bank account change missed the payroll cutoff. Will the payment fail?',
        reply: 'It will go to the old bank account. If that account is closed the payment is returned to you; you can then pay the employee with an off-cycle payment.',
      },
    ],
  },
  {
    slug: '2fa-reset',
    expected: 'failing',
    phase: 'afterArticles',
    requests: [
      {
        summary: 'Lost phone, cannot log in with two-factor authentication',
        description: 'I lost my phone and now I cannot sign in because of the two-factor authentication code.',
        reply: 'An account owner can reset your two-factor authentication under Settings > Team > Members. Once reset you will enrol your new phone at sign-in.',
      },
      {
        summary: 'Reset 2FA for an employee who got a new phone',
        description: 'One of our admins got a new phone and needs their two-factor authentication reset.',
        reply: 'Any account owner can do this under Settings > Team > Members > Reset two-factor authentication.',
      },
      {
        summary: 'Two-factor authentication code not working after new phone',
        description: 'Got a new phone and my two-factor authentication codes are rejected, cannot log in.',
        reply: 'Codes are tied to the old phone. Ask an account owner to reset your two-factor authentication, then enrol the new phone.',
      },
      {
        summary: 'Locked out, need two-factor authentication reset',
        description: 'I am the only account owner and I am locked out because my authenticator app was wiped.',
        reply: 'As the only owner we need to verify your identity first. Reply from the account email address and we will reset 2FA. Article: {{article:2fa}}',
      },
      {
        summary: 'How to reset two factor authentication for team member',
        description: 'How do I reset two factor authentication for a team member who is locked out?',
        reply: 'Go to Settings > Team > Members, pick the team member and choose Reset two-factor authentication.',
      },
      {
        summary: 'New phone, two-factor login code not received',
        description: 'Switched to a new phone and now I cannot get the two-factor login code. Please reset.',
        reply: 'I have asked your account owner to reset two-factor authentication for you from Settings > Team > Members.',
      },
    ],
  },
  {
    slug: 'tax-forms',
    expected: 'hidden',
    phase: 'afterArticles',
    requests: [
      {
        summary: 'W-2 tax form missing for employee',
        description: 'One of our employees cannot find their W-2 year-end tax form in the portal.',
        reply: 'I have regenerated the W-2 from Filings > Year-end forms. It will appear under Documents > Tax forms within 24 hours. Internal steps: {{internal:tax-forms-internal}}',
      },
      {
        summary: 'Need to reissue year-end tax form',
        description: 'An employee moved house and needs the year-end tax form reissued with the new address.',
        reply: 'Update the home address on the employee record first, then we regenerate the year-end tax form. Following {{internal:tax-forms-internal}}',
      },
      {
        summary: 'Wrong amount on W-2, need corrected tax form',
        description: 'The W-2 tax form shows the wrong wages. How do we get a corrected form?',
        reply: 'Because it was already filed we issue a corrected W-2c rather than regenerating. Procedure: {{internal:tax-forms-internal}}',
      },
      {
        summary: 'Year-end tax form not showing in documents',
        description: 'Our staff say the year-end tax form is not showing under documents.',
        reply: 'Regenerated from Filings > Year-end forms; it shows in Documents > Tax forms within 24 hours. See {{internal:tax-forms-internal}}',
      },
      {
        summary: 'Missing 1099 tax form for contractor',
        description: 'A contractor never received their 1099 year-end tax form.',
        reply: 'I regenerated the 1099 year-end form; it will be in Documents > Tax forms within 24 hours. Steps: {{internal:tax-forms-internal}}',
      },
    ],
  },
  {
    slug: 'add-employee',
    expected: 'covered',
    phase: 'beforeArticles',
    requests: [
      {
        summary: 'How to add a new employee to payroll',
        description: 'We hired someone who starts next week. How do I add a new employee to payroll?',
        reply: 'Open People > Add employee, enter their details and send the self-onboarding invite before the payroll cutoff.',
      },
      {
        summary: 'Add new hire to next pay run',
        description: 'New hire not showing in the next pay run. How do I add the new employee?',
        reply: 'Add them under People > Add employee before cutoff; they then appear under Next pay run.',
      },
      {
        summary: 'Adding a new employee to payroll before cutoff',
        description: 'What details do I need to add a new employee to payroll before the cutoff?',
        reply: 'Legal name, start date, salary and tax details. The employee adds their own bank account through the onboarding invite.',
      },
      {
        summary: 'New employee missing from payroll',
        description: 'We added a new employee but they are missing from payroll for this month.',
        reply: 'They were added after cutoff. Employees added after cutoff are paid in the following run, or you can run an off-cycle payment.',
      },
    ],
  },
  {
    slug: 'accounting-export',
    expected: 'missing',
    phase: 'afterArticles',
    requests: [
      {
        summary: 'Export payroll journal to QuickBooks',
        description: 'How can I export the payroll journal into QuickBooks after each pay run?',
        reply: 'Go to Reports > Payroll journal, choose the pay run and export as CSV, then use the QuickBooks journal import. A direct QuickBooks connection is available under Settings > Integrations.',
      },
      {
        summary: 'Payroll journal export for Xero',
        description: 'Can we export payroll journal entries to Xero?',
        reply: 'Yes. Connect Xero under Settings > Integrations and each pay run posts a journal automatically, or export the payroll journal CSV from Reports.',
      },
      {
        summary: 'Accounting integration not posting payroll journal',
        description: 'Our accounting integration stopped posting the payroll journal after the last pay run.',
        reply: 'The accounting connection token expired. Reconnect it under Settings > Integrations and re-post the journal from Reports > Payroll journal.',
      },
      {
        summary: 'How to export payroll journal entries to accounting software',
        description: 'Need to get payroll journal entries into our accounting software each month.',
        reply: 'Use Reports > Payroll journal and export CSV, or connect QuickBooks or Xero under Settings > Integrations for automatic posting.',
      },
      {
        summary: 'Payroll journal CSV export format for QuickBooks',
        description: 'What format does the payroll journal CSV export use? QuickBooks rejects the import.',
        reply: 'Choose the QuickBooks format option when exporting the payroll journal; the generic CSV uses different column names.',
      },
    ],
  },
  {
    slug: 'noise',
    expected: 'noise',
    phase: 'afterArticles',
    requests: [
      {
        summary: 'Invoice for November subscription',
        description: 'Please send a copy of our November invoice for the Ledgerly subscription.',
        reply: 'I have emailed the invoice to the billing contact on file.',
      },
      {
        summary: 'Cancel our trial account',
        description: 'We decided not to continue, please cancel our trial.',
        reply: 'Your trial has been cancelled and no charges were made.',
      },
      {
        summary: 'Holiday pay calculation question',
        description: 'How is holiday pay calculated for part-time staff with irregular hours?',
        reply: 'Holiday pay uses the average weekly earnings over the previous 52 paid weeks.',
      },
      {
        summary: 'Request for a product demo',
        description: 'Our HR director would like a demo of the time tracking module.',
        reply: 'I have passed this to our sales team, who will contact you to book a demo.',
      },
      {
        summary: 'Change company legal name',
        description: 'Our company changed its legal name, how do we update it?',
        reply: 'Update it under Settings > Company. Filings use the new name from the next period.',
      },
      {
        summary: 'Feature request: dark mode',
        description: 'Would love a dark mode for the dashboard.',
        reply: 'Thanks, I have logged this with the product team.',
      },
    ],
  },
];

export function sampleRequestCount(): number {
  return SAMPLE_TOPICS.reduce((n, t) => n + t.requests.length, 0);
}
