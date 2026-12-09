import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';

interface Project {
  name: string;
  slug: string;
  tagline: string;
  desc: string;
  tech: string[];
  route: string;
  url: string;
  live: boolean;
  emoji: string;
  accentColor: string;
  iconBg: string;
  iconColor: string;
  tiIcon: string;
  logo?: string;
}

@Component({
  selector: 'app-projects',
  standalone: true,
  templateUrl: './projects.component.html',
  styleUrl: './projects.component.scss'
})
export class ProjectsComponent {
  private router = inject(Router);
  flippedCards = new Set<string>();

  projects: Project[] = [
    {
      name: 'FreeFlix',
      slug: 'freeflix',
      tagline: 'Real HLS streaming — FFmpeg, CMAF, H.264, HEVC, AV1 multi-codec pipeline.',
      desc: 'Netflix-style streaming platform with adaptive bitrate, JWT auth, watch history, ratings and My List.',
      tech: ['Angular 19', 'HLS.js', 'Node.js', 'FFmpeg', 'Cloudflare R2', 'PostgreSQL'],
      route: '/freeflix',
      url: 'shivamsingh.website/freeflix',
      live: true,
      emoji: '🎬',
      accentColor: '#E50914',
      iconBg: '#000000',
      iconColor: '#E50914',
      tiIcon: 'ti-device-tv',
      logo: '/freeflix.jpeg'
    },
    {
      name: 'RAG System',
      slug: 'rag',
      tagline: 'Upload PDF, ask questions. Gemini AI + pgvector semantic search with citations.',
      desc: 'Document intelligence platform — upload any PDF and get answers with exact source citations.',
      tech: ['Gemini AI', 'pgvector', 'Node.js', 'Angular 19', 'PostgreSQL'],
      route: '/rag',
      url: 'shivamsingh.website/rag',
      live: true,
      emoji: '🤖',
      accentColor: '#A32D2D',
      iconBg: '#A32D2D',
      iconColor: '#ffffff',
      tiIcon: 'ti-brain',
      logo: '/RAG.png'
    },
    {
      name: 'Monitoring',
      slug: 'monitoring',
      tagline: 'Framework-agnostic session recorder — clicks, navigation, errors. Replay dashboard.',
      desc: 'Vanilla JS recorder injected via script tag. Captures clicks, scroll, navigation and JS errors. Angular dashboard with session replay and event timeline.',
      tech: ['Vanilla JS', 'Angular 19', 'Node.js', 'PostgreSQL'],
      route: '/monitoring',
      url: 'shivamsingh.website/monitoring',
      live: true,
      emoji: '📊',
      accentColor: '#89b4fa',
      iconBg: '#E6F1FB',
      iconColor: '#185FA5',
      tiIcon: 'ti-activity',
      logo: '/Monitoring.png'
    },
    {
      name: 'Toolkit',
      slug: 'tools',
      tagline: 'PDF, image and dev tools that run 100% in the browser. Files never leave your device.',
      desc: 'Merge PDFs, compress images, format JSON and decode JWTs, all on-device with no uploads.',
      tech: ['Angular 19', 'pdf-lib', 'Canvas API', 'Signals', 'Lazy routes'],
      route: '/tools',
      url: 'shivamsingh.website/tools',
      live: true,
      emoji: '🧰',
      accentColor: '#a6e3a1',
      iconBg: '#1e3a2f',
      iconColor: '#a6e3a1',
      tiIcon: 'ti-tools'
    }
  ];

  toggleFlip(slug: string): void {
    if (this.flippedCards.has(slug)) {
      this.flippedCards.delete(slug);
    } else {
      this.flippedCards.add(slug);
    }
  }

  isFlipped(slug: string): boolean {
    return this.flippedCards.has(slug);
  }

  openProject(event: Event, project: Project): void {
    event.stopPropagation();
    if (project.live) {
      this.router.navigate([project.route]);
    }
  }
}
