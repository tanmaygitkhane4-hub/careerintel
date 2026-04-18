import { prisma } from '../../config/database';
import type { Repository, CodeAnalysis, Commit } from '@prisma/client';

interface ScoringInput {
  repositories: (Repository & { 
    analysis: CodeAnalysis | null;
    commits: Commit[];
  })[];
  userId: string;
}

interface ScoreBreakdown {
  codeQuality: { score: number; weight: number; details: string[] };
  projectDepth: { score: number; weight: number; details: string[] };
  consistency: { score: number; weight: number; details: string[] };
  uiUx: { score: number; weight: number; details: string[] };
  security: { score: number; weight: number; details: string[] };
}

export class ScoringEngine {
  /**
   * Scoring Weights:
   * - Code Quality: 30% (most important signal of engineering maturity)
   * - Project Depth: 25% (variety and complexity of work)
   * - Consistency: 15% (commit history, activity patterns)
   * - UI/UX: 10% (frontend quality, README, docs)
   * - Security: 20% (secure coding practices)
   */
  private readonly WEIGHTS = {
    codeQuality: 0.30,
    projectDepth: 0.25,
    consistency: 0.15,
    uiUx: 0.10,
    security: 0.20,
  };

  async calculateScore(input: ScoringInput) {
    const { repositories, userId } = input;
    
    if (repositories.length === 0) {
      return this.saveScore(userId, {
        overall: 0,
        codeQuality: 0,
        projectDepth: 0,
        consistency: 0,
        uiUx: 0,
        security: 0,
        level: 'JUNIOR',
        percentile: 0,
        skillTags: [],
        breakdown: {},
      });
    }

    const breakdown = this.computeBreakdown(repositories);
    
    // Weighted overall score
    const overall = 
      breakdown.codeQuality.score * this.WEIGHTS.codeQuality +
      breakdown.projectDepth.score * this.WEIGHTS.projectDepth +
      breakdown.consistency.score * this.WEIGHTS.consistency +
      breakdown.uiUx.score * this.WEIGHTS.uiUx +
      breakdown.security.score * this.WEIGHTS.security;

    const level = this.determineLevel(overall);
    const percentile = this.estimatePercentile(overall);
    const skillTags = this.extractSkillTags(repositories);

    return this.saveScore(userId, {
      overall: Math.round(overall),
      codeQuality: Math.round(breakdown.codeQuality.score),
      projectDepth: Math.round(breakdown.projectDepth.score),
      consistency: Math.round(breakdown.consistency.score),
      uiUx: Math.round(breakdown.uiUx.score),
      security: Math.round(breakdown.security.score),
      level,
      percentile,
      skillTags,
      breakdown,
    });
  }

  private computeBreakdown(repos: ScoringInput['repositories']): ScoreBreakdown {
    return {
      codeQuality: this.scoreCodeQuality(repos),
      projectDepth: this.scoreProjectDepth(repos),
      consistency: this.scoreConsistency(repos),
      uiUx: this.scoreUiUx(repos),
      security: this.scoreSecurity(repos),
    };
  }

  private scoreCodeQuality(repos: ScoringInput['repositories']) {
    const analyzed = repos.filter(r => r.analysis);
    const details: string[] = [];
    
    if (analyzed.length === 0) {
      return { score: 50, weight: this.WEIGHTS.codeQuality, details: ['No analysis data'] };
    }

    // Average quality scores from code analyses
    const avgQuality = analyzed.reduce((sum, r) => sum + (r.analysis?.qualityScore || 0), 0) / analyzed.length;
    
    // Test coverage bonus
    const testCoverage = analyzed.reduce((sum, r) => sum + (r.analysis?.testCoverage || 0), 0) / analyzed.length;
    const testBonus = testCoverage * 0.2;

    // Comment ratio bonus
    const commentRatio = analyzed.reduce((sum, r) => sum + (r.analysis?.commentRatio || 0), 0) / analyzed.length;
    const commentBonus = Math.min(commentRatio * 10, 10);

    const score = Math.min(100, avgQuality + testBonus + commentBonus);
    
    if (testCoverage > 50) details.push(`${Math.round(testCoverage)}% test coverage`);
    if (avgQuality > 70) details.push('Clean code practices detected');
    
    return { score, weight: this.WEIGHTS.codeQuality, details };
  }

  private scoreProjectDepth(repos: ScoringInput['repositories']) {
    const details: string[] = [];
    
    // Stars signal value/impact
    const totalStars = repos.reduce((sum, r) => sum + r.stars, 0);
    const starScore = Math.min(30, Math.log10(totalStars + 1) * 15);

    // Language diversity
    const languages = new Set(repos.map(r => r.language).filter(Boolean));
    const langScore = Math.min(25, languages.size * 5);

    // Non-fork, non-trivial projects
    const ownProjects = repos.filter(r => !r.isFork && r.size > 100);
    const projectScore = Math.min(30, ownProjects.length * 3);

    // Recent activity
    const recentRepos = repos.filter(r => {
      if (!r.pushedAt) return false;
      const monthsAgo = (Date.now() - r.pushedAt.getTime()) / (1000 * 60 * 60 * 24 * 30);
      return monthsAgo < 6;
    });
    const recencyScore = Math.min(15, recentRepos.length * 3);

    const score = starScore + langScore + projectScore + recencyScore;
    
    if (languages.size > 3) details.push(`${languages.size} languages used`);
    if (ownProjects.length > 5) details.push(`${ownProjects.length} original projects`);
    
    return { score: Math.min(100, score), weight: this.WEIGHTS.projectDepth, details };
  }

  private scoreConsistency(repos: ScoringInput['repositories']) {
    const details: string[] = [];
    const allCommits = repos.flatMap(r => r.commits);
    
    if (allCommits.length === 0) {
      return { score: 20, weight: this.WEIGHTS.consistency, details: ['No commit history'] };
    }

    // Commit frequency over last 6 months
    const sixMonthsAgo = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);
    const recentCommits = allCommits.filter(c => c.committedAt > sixMonthsAgo);
    const commitFrequency = Math.min(50, (recentCommits.length / 180) * 30 * 10);

    // Commit message quality (avg length as proxy)
    const avgMsgLen = allCommits.reduce((s, c) => s + c.message.length, 0) / allCommits.length;
    const msgQualityScore = Math.min(25, (avgMsgLen / 50) * 25);

    // Streak - simplified: repos with consistent pushes
    const activeRepos = repos.filter(r => r.commits.length > 10);
    const streakScore = Math.min(25, activeRepos.length * 5);

    const score = commitFrequency + msgQualityScore + streakScore;
    
    if (recentCommits.length > 30) details.push(`${recentCommits.length} commits in last 6 months`);
    
    return { score: Math.min(100, score), weight: this.WEIGHTS.consistency, details };
  }

  private scoreUiUx(repos: ScoringInput['repositories']) {
    const details: string[] = [];
    
    // README quality
    const withReadme = repos.filter(r => r.hasReadme).length;
    const readmeScore = Math.min(40, (withReadme / Math.max(repos.length, 1)) * 40);

    // Topics/tags as documentation signal
    const withTopics = repos.filter(r => r.topics.length > 0).length;
    const topicScore = Math.min(20, (withTopics / Math.max(repos.length, 1)) * 20);

    // Frontend frameworks detection
    const frontendLangs = ['TypeScript', 'JavaScript', 'CSS', 'HTML'];
    const hasFrontend = repos.some(r => frontendLangs.includes(r.language || ''));
    const frontendScore = hasFrontend ? 40 : 20;

    const score = readmeScore + topicScore + frontendScore;
    
    if (withReadme > repos.length * 0.7) details.push('Good README documentation');
    
    return { score: Math.min(100, score), weight: this.WEIGHTS.uiUx, details };
  }

  private scoreSecurity(repos: ScoringInput['repositories']) {
    const details: string[] = [];
    
    // Check for .env files, secrets in repos (inverse signal - their absence is good)
    // Test coverage as security signal (tested code = more secure)
    const analyzed = repos.filter(r => r.analysis);
    const avgTestCoverage = analyzed.length > 0
      ? analyzed.reduce((s, r) => s + (r.analysis?.testCoverage || 0), 0) / analyzed.length
      : 0;
    
    const testSecurityScore = Math.min(40, avgTestCoverage * 0.4);

    // Private repos (shows awareness of IP)
    const privateRatio = repos.filter(r => r.isPrivate).length / Math.max(repos.length, 1);
    const privateScore = Math.min(20, privateRatio * 40);

    // Non-fork, original work (shows understanding)
    const nonForkRatio = repos.filter(r => !r.isFork).length / Math.max(repos.length, 1);
    const originalityScore = Math.min(40, nonForkRatio * 40);

    const score = testSecurityScore + privateScore + originalityScore;
    
    if (avgTestCoverage > 40) details.push('Security-conscious testing patterns');
    
    return { score: Math.min(100, score), weight: this.WEIGHTS.security, details };
  }

  private determineLevel(score: number): 'JUNIOR' | 'MID' | 'SENIOR' | 'STAFF' {
    if (score >= 85) return 'STAFF';
    if (score >= 70) return 'SENIOR';
    if (score >= 50) return 'MID';
    return 'JUNIOR';
  }

  private estimatePercentile(score: number): number {
    // Approximation based on normal distribution of developers
    // Score 50 ≈ 50th percentile, 70 ≈ 80th, 85 ≈ 95th
    if (score >= 90) return 98;
    if (score >= 85) return 95;
    if (score >= 75) return 85;
    if (score >= 65) return 70;
    if (score >= 55) return 55;
    if (score >= 45) return 40;
    return 25;
  }

  private extractSkillTags(repos: ScoringInput['repositories']): string[] {
    const langCount: Record<string, number> = {};
    
    repos.forEach(r => {
      if (r.language) {
        langCount[r.language] = (langCount[r.language] || 0) + 1;
      }
      
      const langs = r.languages as Record<string, number>;
      Object.keys(langs).forEach(lang => {
        langCount[lang] = (langCount[lang] || 0) + 1;
      });
    });

    return Object.entries(langCount)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 10)
      .map(([lang]) => lang);
  }

  private async saveScore(userId: string, data: {
    overall: number;
    codeQuality: number;
    projectDepth: number;
    consistency: number;
    uiUx: number;
    security: number;
    level: string;
    percentile: number;
    skillTags: string[];
    breakdown: any;
  }) {
    const existing = await prisma.score.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });

    const payload = { ...data, level: data.level as any };

    if (existing) {
      return prisma.score.update({
        where: { id: existing.id },
        data: payload,
      });
    }

    return prisma.score.create({
      data: { userId, ...payload },
    });
  }
}

export const scoringEngine = new ScoringEngine();
