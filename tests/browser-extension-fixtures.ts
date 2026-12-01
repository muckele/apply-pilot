// Synthetic form reports (schema v1) shaped like Greenhouse, Lever and Ashby forms. No real
// employer or applicant data.

type FieldType = "TEXT" | "EMAIL" | "TEL" | "URL" | "TEXTAREA" | "SELECT_ONE" | "FILE_UPLOAD";

function field(question: string, fieldType: FieldType, options: { required?: boolean; choices?: string[]; autocomplete?: string | null } = {}) {
  return {
    question,
    helpText: null,
    fieldType,
    unsupportedReason: null,
    required: options.required ?? false,
    autocomplete: options.autocomplete ?? null,
    constraints: {
      minLength: null,
      maxLength: null,
      min: null,
      max: null,
      step: null,
      acceptedFileTypes: [],
      multiple: false
    },
    choices: (options.choices ?? []).map((label) => ({ label, disabled: false }))
  };
}

export const SYNTHETIC_REPORTS = {
  greenhouse: {
    url: "https://job-boards.greenhouse.io/synthetic-co/jobs/4000001",
    host: "job-boards.greenhouse.io",
    report: {
      schemaVersion: 1,
      forms: [{
        title: "Apply for this job",
        sections: [{
          heading: null,
          fields: [
            field("First Name", "TEXT", { required: true }),
            field("Last Name", "TEXT", { required: true }),
            field("Email", "EMAIL", { required: true }),
            field("Phone", "TEL"),
            field("Resume/CV", "FILE_UPLOAD", { required: true }),
            field("LinkedIn Profile", "URL"),
            field("Are you legally authorized to work in the United States?", "SELECT_ONE", { choices: ["Yes", "No"] })
          ]
        }]
      }]
    }
  },
  lever: {
    url: "https://jobs.lever.co/synthetic-co/11111111-2222-3333-4444-555555555555/apply",
    host: "jobs.lever.co",
    report: {
      schemaVersion: 1,
      forms: [{
        title: null,
        sections: [{
          heading: "Submit your application",
          fields: [
            field("Full name", "TEXT", { required: true }),
            field("Email", "EMAIL", { required: true }),
            field("Phone", "TEL"),
            field("LinkedIn URL", "URL"),
            field("Additional information", "TEXTAREA")
          ]
        }]
      }]
    }
  },
  ashby: {
    url: "https://jobs.ashbyhq.com/synthetic-co/6f1c1a52-0000-4000-8000-000000000001/application",
    host: "jobs.ashbyhq.com",
    report: {
      schemaVersion: 1,
      forms: [{
        title: null,
        sections: [{
          heading: null,
          fields: [
            field("Name", "TEXT", { required: true }),
            field("Email", "EMAIL", { required: true }),
            field("Why this team?", "TEXTAREA", { required: true }),
            field("LinkedIn", "TEXT")
          ]
        }]
      }]
    }
  }
} as const;
