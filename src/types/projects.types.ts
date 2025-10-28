export interface WebsiteContentType {
  websiteDescription: string;
  pages: any[];
}

export interface ProjectType {
  // this is the old

  // userId: string;
  // businessName: string;
  // businessType: string;
  // websiteDescription: string;
  // websiteService: string[];
  // businessLocation: string;
  // targetAudience: string;
  // voiceTone: string;
  // theme: string;

  // This is the new 
  
    userId: string;
    businessName: string;
    industry: string;
    websiteDescription: string;
    brandPersonality: string[];
    mainGoal: string;
    targetAudience: string;
    primaryAction?: string;
    websiteType: string;
    sellingProducts?: string;
    multiLanguage?: string;
    logo?: File | null;
    typography?: string;
    brandColors?: {
      primary?: string;
      secondary?: string;
    };
    designWebsiteType?: string;
    specialEffects?: string[];
    mobileFirst: string;
    pages: string[];
}

export interface GitHubBranch {
  name: string;
  commit: {
    sha: string;
    url: string;
  };
  protected?: boolean;
}
