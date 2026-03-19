// Worker Management JavaScript

const API_BASE = window.location.origin;
const API_KEY = 'logotestkey'; // Should be from config

// Initialize page
document.addEventListener('DOMContentLoaded', () => {
    refreshStatus();
    loadWorkerLogs();
    
    // Auto-refresh every 5 seconds
    setInterval(refreshStatus, 5000);
    setInterval(loadWorkerLogs, 10000);
});

// Refresh worker status
async function refreshStatus() {
    try {
        const response = await fetch(`${API_BASE}/api/v1/worker/status`, {
            headers: { 'X-API-Key': API_KEY }
        });
        
        if (!response.ok) throw new Error('Failed to fetch worker status');
        
        const data = await response.json();
        
        // Update status cards
        document.getElementById('workerStatus').textContent = data.running ? '✅ 运行中' : '❌ 已停止';
        document.getElementById('queueLength').textContent = data.queueLength || 0;
        document.getElementById('processingCount').textContent = data.processingCount || 0;
        document.getElementById('proxyCount').textContent = data.proxyCount || 0;
        
        // Update worker details
        if (data.workers && data.workers.length > 0) {
            const worker = data.workers[0];
            document.getElementById('worker1Pid').textContent = worker.pid || '-';
            document.getElementById('worker1Task').textContent = worker.currentTask || '-';
            document.getElementById('worker1Progress').textContent = worker.progress || '-';
            document.getElementById('worker1Proxy').textContent = worker.proxy || '-';
        }
        
    } catch (error) {
        console.error('Error refreshing status:', error);
        document.getElementById('workerStatus').textContent = '❌ 连接失败';
    }
}

// Restart worker
async function restartWorker() {
    if (!confirm('确定要重启 Worker 吗？当前正在处理的任务将被中断。')) {
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/api/v1/worker/restart`, {
            method: 'POST',
            headers: { 'X-API-Key': API_KEY }
        });
        
        const data = await response.json();
        
        if (data.success) {
            alert('✅ Worker 重启成功！');
            refreshStatus();
        } else {
            alert('❌ Worker 重启失败: ' + (data.error || '未知错误'));
        }
    } catch (error) {
        alert('❌ Worker 重启失败: ' + error.message);
    }
}

// Stop worker
async function stopWorker() {
    if (!confirm('确定要停止 Worker 吗？队列中的任务将不会被处理。')) {
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/api/v1/worker/stop`, {
            method: 'POST',
            headers: { 'X-API-Key': API_KEY }
        });
        
        const data = await response.json();
        
        if (data.success) {
            alert('✅ Worker 已停止！');
            refreshStatus();
        } else {
            alert('❌ Worker 停止失败: ' + (data.error || '未知错误'));
        }
    } catch (error) {
        alert('❌ Worker 停止失败: ' + error.message);
    }
}

// Clear queue
async function clearQueue() {
    if (!confirm('确定要清空任务队列吗？所有等待中的任务将被删除。')) {
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/api/v1/worker/queue/clear`, {
            method: 'POST',
            headers: { 'X-API-Key': API_KEY }
        });
        
        const data = await response.json();
        
        if (data.success) {
            alert('✅ 队列已清空！删除了 ' + (data.deletedCount || 0) + ' 个任务');
            refreshStatus();
        } else {
            alert('❌ 清空队列失败: ' + (data.error || '未知错误'));
        }
    } catch (error) {
        alert('❌ 清空队列失败: ' + error.message);
    }
}

// Load worker logs
async function loadWorkerLogs() {
    try {
        const response = await fetch(`${API_BASE}/api/v1/worker/logs?limit=50`, {
            headers: { 'X-API-Key': API_KEY }
        });
        
        if (!response.ok) throw new Error('Failed to fetch logs');
        
        const data = await response.json();
        
        const logsContainer = document.getElementById('workerLogs');
        
        if (data.logs && data.logs.length > 0) {
            logsContainer.innerHTML = data.logs.map(log => {
                let className = 'log-entry';
                if (log.level === 'ERROR') className += ' error';
                else if (log.level === 'SUCCESS' || log.level === 'INFO') className += ' info';
                
                return `<div class="${className}">
                    [${new Date(log.timestamp).toLocaleString()}] ${log.level}: ${log.message}
                </div>`;
            }).join('');
        } else {
            logsContainer.innerHTML = '<div class="log-entry">暂无日志</div>';
        }
        
    } catch (error) {
        console.error('Error loading logs:', error);
        document.getElementById('workerLogs').innerHTML = '<div class="log-entry error">加载日志失败</div>';
    }
}
