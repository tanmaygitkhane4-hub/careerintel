import { Router, Request, Response, NextFunction } from 'express';
import { authenticate } from '../../shared/middleware/auth.middleware';
import { prisma } from '../../config/database';
import { analysisQueue } from '../../queue/queue.manager';

const router = Router();
router.use(authenticate);

// Trigger full analysis
router.post('/start', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.userId;
    const user = await prisma.user.findUnique({ where: { id: userId } });

    if (!user?.githubUsername) {
      return res.status(400).json({ success: false, error: 'No GitHub account linked' });
    }

    const job = await prisma.analysisJob.create({
      data: { userId, type: 'FULL_ANALYSIS', status: 'QUEUED', message: 'Queued...' },
    });

    if (!analysisQueue) {
      return res.status(503).json({ success: false, error: 'Queue not ready, please retry' });
    }
    const bullJob = await analysisQueue.add('full-analysis', {
      jobId: job.id,
      userId,
      githubUsername: user.githubUsername,
    }, { attempts: 3, backoff: { type: 'exponential', delay: 5000 } });

    await prisma.analysisJob.update({
      where: { id: job.id },
      data: { bullJobId: bullJob.id?.toString() },
    });

    res.json({ success: true, data: { jobId: job.id } });
  } catch (error) {
    next(error);
  }
});

// Get analysis results
router.get('/results', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = (req as any).user.userId;
    const [score, repos, jobs] = await Promise.all([
      prisma.score.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } }),
      prisma.repository.findMany({
        where: { userId },
        include: { analysis: true, _count: { select: { commits: true } } },
        orderBy: { stars: 'desc' },
        take: 20,
      }),
      prisma.analysisJob.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
    ]);
    res.json({ success: true, data: { score, repositories: repos, recentJobs: jobs } });
  } catch (error) {
    next(error);
  }
});

export { router as analysisRouter };
