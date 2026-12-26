import type { MapModel } from '../core/model';
import type { Camera } from '../view/camera';
import { rgba } from './color';
import type { Theme } from './theme';

const WIDTH = 168;
const HEIGHT = 112;

/** Small overview of the whole map. Click or drag it to travel. */
export class Minimap {
	readonly canvas: HTMLCanvasElement;
	private scale = 1;
	private centerX = 0;
	private centerY = 0;

	constructor(container: HTMLElement, onTravel: (x: number, y: number) => void) {
		this.canvas = container.createEl('canvas', { cls: 'onix-minimap' });
		const travel = (event: PointerEvent) => {
			event.stopPropagation();
			event.preventDefault();
			onTravel(
				(event.offsetX - WIDTH / 2) / this.scale + this.centerX,
				(event.offsetY - HEIGHT / 2) / this.scale + this.centerY,
			);
		};
		this.canvas.addEventListener('pointerdown', (event) => {
			this.canvas.setPointerCapture(event.pointerId);
			travel(event);
		});
		this.canvas.addEventListener('pointermove', (event) => {
			if (this.canvas.hasPointerCapture(event.pointerId)) travel(event);
		});
	}

	draw(model: MapModel, camera: Camera, theme: Theme, ratio: number): void {
		const ctx = this.canvas.getContext('2d');
		if (!ctx || model.order.length === 0) return;
		if (this.canvas.width !== WIDTH * ratio) {
			this.canvas.width = WIDTH * ratio;
			this.canvas.height = HEIGHT * ratio;
		}
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (const node of model.order) {
			minX = Math.min(minX, node.x - node.w / 2);
			maxX = Math.max(maxX, node.x + node.w / 2);
			minY = Math.min(minY, node.y - node.h / 2);
			maxY = Math.max(maxY, node.y + node.h / 2);
		}
		this.centerX = (minX + maxX) / 2;
		this.centerY = (minY + maxY) / 2;
		this.scale = Math.min((WIDTH - 20) / (maxX - minX || 1), (HEIGHT - 20) / (maxY - minY || 1), 0.4);

		ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
		ctx.clearRect(0, 0, WIDTH, HEIGHT);
		const px = (x: number) => (x - this.centerX) * this.scale + WIDTH / 2;
		const py = (y: number) => (y - this.centerY) * this.scale + HEIGHT / 2;

		for (const node of model.order) {
			ctx.fillStyle = rgba(node.rgb ?? theme.muted, node.isFolder ? 0.95 : 0.55);
			if (node.labelBelow) {
				const radius = Math.max((node.badge / 2) * this.scale, 0.9);
				ctx.beginPath();
				ctx.arc(px(node.x), py(node.y), radius, 0, Math.PI * 2);
				ctx.fill();
			} else {
				const w = Math.max(node.w * this.scale, 2);
				const h = Math.max(node.h * this.scale * 0.7, 1.1);
				ctx.fillRect(px(node.x) - w / 2, py(node.y) - h / 2, w, h);
			}
		}
		const w = (camera.width / camera.zoom) * this.scale;
		const h = (camera.height / camera.zoom) * this.scale;
		const x = px(camera.x) - w / 2;
		const y = py(camera.y) - h / 2;
		ctx.fillStyle = rgba(theme.accent, 0.08);
		ctx.strokeStyle = rgba(theme.accent, 0.9);
		ctx.lineWidth = 1.2;
		ctx.beginPath();
		ctx.roundRect(x, y, w, h, 3);
		ctx.fill();
		ctx.stroke();
	}
}
