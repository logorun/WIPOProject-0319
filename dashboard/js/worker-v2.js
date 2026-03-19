// Worker Management v2 JavaScript
// Multi-threaded Slot-based Worker UI

const API_BASE = window.location.origin;
const API_KEY = 'logotestkey';

// Mock Mode - Set to true for development/demo without backend
const USE_MOCK = false;

// Mock Data Generator
const MockData = {
    workers: [
        { id: 1, status: 'running', pid: 12345, processing: 3, completed: 127, errors: 2, progress: 65, currentTask: 'WIPO-2024-001234', load: 75 },
        { id: 2, status: 'running', pid: 12346, processing: 2, completed: 98, errors: 1, progress: 42, currentTask: 'WIPO-2024-001235', load: 60 },
        { id: 3, status: 'running', pid: 12347, processing: 4, completed: 156, errors: 3, progress: 88, currentTask: 'WIPO-2024-001236', load: 92 },
        { id: 4, status: 'paused', pid: 12348, processing: 0, completed: 45, errors: 0, progress: 15, currentTask: '暂停中', load: 0 },
    ],

    getStatus() {
        return {
            running: true,
            queueLength: Math.floor(Math.random() * 50) + 10,
            processingCount: this.workers.filter(w => w.status === 'running').reduce((sum, w) => sum + w.processing, 0),
            proxyCount: 253,
            processingSpeed: Math.floor(Math.random() * 10) + 15,
            successCount: this.workers.reduce((sum, w) => sum + w.completed, 0),
            failCount: this.workers.reduce((sum, w) => sum + w.errors, 0),
            totalTasks: this.workers.reduce((sum, w) => sum + w.completed + w.errors, 0) + 100,
            workers: this.workers
        };
    },

    getLogs() {
        const levels = ['INFO', 'SUCCESS', 'WARN', 'ERROR'];
        const messages = [
            '任务处理完成',
            '代理连接成功',
            '开始处理新任务',
            '代理切换: 192.168.1.xxx',
            '页面加载超时，重试中...',
            '数据解析完成',
            'Redis队列同步',
            'Worker心跳检测'
        ];

        const logs = [];
        for (let i = 0; i < 20; i++) {
            const level = levels[Math.floor(Math.random() * levels.length)];
            const workerId = Math.floor(Math.random() * 4) + 1;
            logs.push({
                timestamp: new Date(Date.now() - i * 30000).toISOString(),
                workerId,
                level,
                message: messages[Math.floor(Math.random() * messages.length)]
            });
        }
        return logs.reverse();
    },

    simulateWorkerChange() {
        // Randomly update worker states
        this.workers.forEach(w => {
            if (w.status === 'running') {
                w.progress = Math.min(100, w.progress + Math.floor(Math.random() * 5));
                w.completed += Math.floor(Math.random() * 2);
                w.load = Math.floor(Math.random() * 30) + 50;
            }
        });
    }
};

// State Management
const state = {
    workers: [],
    maxWorkers: 10,
    minWorkers: 2,
    logs: [],
    metrics: {
        speedHistory: [],
        queueHistory: [],
        successCount: 0,
        failCount: 0
    },
    charts: {},
    autoRefresh: true,
    refreshInterval: null
};

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    initializeCharts();
    initializeSlots();
    refreshStatus();
    loadWorkerLogs();

    // Auto-refresh every 5 seconds
    state.refreshInterval = setInterval(() => {
        if (state.autoRefresh) {
            refreshStatus();
            loadWorkerLogs();
        }
    }, 5000);
});

// Initialize Worker Slots (Empty placeholders)
function initializeSlots() {
    const grid = document.getElementById('workerSlotsGrid');
    grid.innerHTML = '';

    // Create 10 slot placeholders
    for (let i = 1; i <= 10; i++) {
        const slot = createEmptySlot(i);
        grid.appendChild(slot);
    }
    updateSlotCount();
}

// Create Empty Slot
function createEmptySlot(index) {
    const slot = document.createElement('div');
    slot.className = 'worker-slot empty';
    slot.id = `slot-${index}`;
    slot.innerHTML = `
        <div class="empty-slot-content">
            <div class="empty-slot-icon">🔌</div>
            <div class="empty-slot-text">插槽 #${index}<br><small>点击添加 Worker</small></div>
        </div>
    `;
    slot.onclick = () => openAddWorkerModal(index);
    return slot;
}

// Create Active Worker Slot
function createWorkerSlot(worker) {
    const slot = document.createElement('div');
    slot.className = `worker-slot ${worker.status}`;
    slot.id = `slot-${worker.slotIndex}`;
    slot.onclick = null;

    const statusBadge = getStatusBadge(worker.status);
    const progress = worker.progress || 0;

    slot.innerHTML = `
        <div class="slot-header">
            <span class="slot-title">Worker #${worker.id}</span>
            <span class="slot-status-badge ${worker.status}">
                <span class="status-dot"></span>
                ${statusBadge}
            </span>
        </div>
        <div class="slot-stats">
            <div class="stat-item">
                <span class="stat-label">PID</span>
                <span class="stat-value">${worker.pid || '-'}</span>
            </div>
            <div class="stat-item">
                <span class="stat-label">处理中</span>
                <span class="stat-value">${worker.processing || 0}</span>
            </div>
            <div class="stat-item">
                <span class="stat-label">已完成</span>
                <span class="stat-value">${worker.completed || 0}</span>
            </div>
            <div class="stat-item">
                <span class="stat-label">错误</span>
                <span class="stat-value error">${worker.errors || 0}</span>
            </div>
        </div>
        <div class="slot-progress">
            <div class="progress-bar-bg">
                <div class="progress-bar-fill" style="width: ${progress}%"></div>
            </div>
        </div>
        <div class="slot-current-task">
            <div class="task-label">当前任务</div>
            <div class="task-value">${worker.currentTask || '空闲'}</div>
        </div>
        <div class="slot-actions">
            <button class="btn btn-sm btn-${worker.status === 'running' ? 'warning' : 'success'}" 
                    onclick="toggleWorker(${worker.id})">
                ${worker.status === 'running' ? '⏸️ 暂停' : '▶️ 启动'}
            </button>
            <button class="btn btn-sm btn-primary" onclick="restartWorker(${worker.id})">
                🔄 重启
            </button>
            <button class="btn btn-sm btn-secondary" onclick="viewWorkerLogs(${worker.id})">
                📋 日志
            </button>
        </div>
    `;

    return slot;
}

// Get Status Badge Text
function getStatusBadge(status) {
    const badges = {
        running: '运行中',
        stopped: '已停止',
        error: '错误',
        paused: '已暂停'
    };
    return badges[status] || status;
}

// Update Slot Count Display
function updateSlotCount() {
    const activeCount = state.workers.filter(w => w.status !== 'empty').length;
    document.getElementById('slotCount').textContent = `(${activeCount}/${state.maxWorkers})`;
    document.getElementById('activeWorkers').textContent = `${activeCount} / ${state.maxWorkers}`;

    // Update button states
    document.getElementById('btnAddWorker').disabled = activeCount >= state.maxWorkers;
    document.getElementById('btnRemoveWorker').disabled = activeCount <= state.minWorkers;
}

// Refresh Worker Status
async function refreshStatus() {
    try {
        let data;

        if (USE_MOCK) {
            // Use mock data for development/demo
            MockData.simulateWorkerChange();
            data = MockData.getStatus();
        } else {
            // 并行获取taskDispatcher状态和Master进程状态
            const [dispatcherRes, masterRes] = await Promise.allSettled([
                fetch(`${API_BASE}/api/v1/worker/status`, {
                    headers: { 'X-API-Key': API_KEY }
                }),
                fetch(`${API_BASE}/api/v1/worker/master/status`, {
                    headers: { 'X-API-Key': API_KEY }
                })
            ]);

            // 解析taskDispatcher响应
            let dispatcherData = { workers: [], queueLength: 0 };
            if (dispatcherRes.status === 'fulfilled' && dispatcherRes.value.ok) {
                const result = await dispatcherRes.value.json();
                dispatcherData = result.success ? result.data : result;
            }

            // 解析Master进程响应
            let masterData = { workers: [], isRunning: false };
            if (masterRes.status === 'fulfilled' && masterRes.value.ok) {
                const result = await masterRes.value.json();
                masterData = result.success ? result.data : result;
            }

            // 合并数据 - 优先使用Master进程数据（更实时）
            const masterWorkers = masterData.workers || [];
            const dispatcherWorkers = dispatcherData.workers || [];

            // 合并Worker数据
            const workerMap = new Map();
            dispatcherWorkers.forEach(w => workerMap.set(w.id, w));
            masterWorkers.forEach(w => {
                const existing = workerMap.get(w.id);
                workerMap.set(w.id, { ...existing, ...w });
            });

            data = {
                running: masterData.isRunning || false,
                queueLength: dispatcherData.queueLength || masterData.workerCount || 0,
                processingCount: masterWorkers.filter(w => w.status === 'busy').length,
                proxyCount: 253, // 从配置获取
                processingSpeed: calculateProcessingSpeed(masterWorkers),
                successCount: masterWorkers.reduce((sum, w) => sum + (w.tasksCompleted || 0), 0),
                failCount: masterWorkers.reduce((sum, w) => sum + (w.errors || 0), 0),
                totalTasks: masterWorkers.reduce((sum, w) => sum + (w.tasksCompleted || 0) + (w.errors || 0), 0),
                workers: Array.from(workerMap.values()).map((w, i) => ({
                    id: w.id || `worker-${i + 1}`,
                    status: w.status === 'busy' ? 'running' : (w.status || 'idle'),
                    pid: w.pid,
                    processing: w.status === 'busy' ? 1 : 0,
                    completed: w.tasksCompleted || 0,
                    errors: w.errors || 0,
                    progress: w.currentTask ? 50 : 0,
                    currentTask: w.currentTask || null,
                    load: w.status === 'busy' ? 75 : 0
                }))
            };
        }

        // Update global status cards
        document.getElementById('queueLength').textContent = data.queueLength || 0;
        document.getElementById('proxyCount').textContent = data.proxyCount || 0;
        document.getElementById('processingSpeed').textContent = `${data.processingSpeed || 0}/min`;

        // Calculate success rate
        const successRate = data.totalTasks > 0
            ? Math.round((data.successCount / data.totalTasks) * 100)
            : 0;
        document.getElementById('successRate').textContent = `${successRate}%`;

        // Update workers
        if (data.workers && data.workers.length > 0) {
            state.workers = data.workers.map((w, i) => ({
                ...w,
                slotIndex: i + 1
            }));
        } else if (data.running) {
            // Master运行中但没有活跃Worker
            state.workers = [];
        }

        renderWorkerSlots();
        updateSlotCount();
        updateCharts(data);

    } catch (error) {
        console.error('Error refreshing status:', error);
        document.getElementById('activeWorkers').textContent = '❌ 连接失败';
    }
}

// 计算处理速度
function calculateProcessingSpeed(workers) {
    if (!workers || workers.length === 0) return 0;
    const totalCompleted = workers.reduce((sum, w) => sum + (w.tasksCompleted || 0), 0);
    // 假设平均每个Worker运行5分钟
    const avgRuntime = 5;
    return Math.round(totalCompleted / (workers.length * avgRuntime));
}

// Render Worker Slots
function renderWorkerSlots() {
    const grid = document.getElementById('workerSlotsGrid');
    grid.innerHTML = '';

    // Render active workers
    state.workers.forEach((worker, index) => {
        const slot = createWorkerSlot({ ...worker, slotIndex: index + 1 });
        grid.appendChild(slot);
    });

    // Fill remaining slots with empty placeholders
    for (let i = state.workers.length + 1; i <= state.maxWorkers; i++) {
        const slot = createEmptySlot(i);
        grid.appendChild(slot);
    }
}

// Add Worker Modal
function addWorker() {
    openAddWorkerModal(null);
}

function openAddWorkerModal(slotIndex) {
    const modal = document.getElementById('addWorkerModal');
    modal.classList.remove('hidden');
    modal.dataset.slotIndex = slotIndex || '';
}

function closeAddWorkerModal() {
    document.getElementById('addWorkerModal').classList.add('hidden');
}

async function confirmAddWorker() {
    const config = document.getElementById('newWorkerConfig').value;
    const proxyStrategy = document.getElementById('newWorkerProxyStrategy').value;
    const concurrency = document.getElementById('newWorkerConcurrency').value;

    if (USE_MOCK) {
        // Mock mode: add a new worker to the list
        const newId = Math.max(...MockData.workers.map(w => w.id), 0) + 1;
        if (MockData.workers.length >= 10) {
            showToast('❌ 已达到最大 Worker 数量 (10)', 'error');
            return;
        }
        MockData.workers.push({
            id: newId,
            status: 'running',
            pid: 10000 + newId,
            processing: 0,
            completed: 0,
            errors: 0,
            progress: 0,
            currentTask: '初始化中...',
            load: 0
        });
        closeAddWorkerModal();
        refreshStatus();
        showToast(`✅ Worker #${newId} 添加成功！(Mock)`, 'success');
        return;
    }

    try {
        // Generate unique worker ID
        const workerId = `worker-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        
        const response = await fetch(`${API_BASE}/api/v1/worker/add`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-API-Key': API_KEY
            },
            body: JSON.stringify({
                workerId: workerId,
                metadata: {
                    config,
                    proxyStrategy,
                    concurrency: parseInt(concurrency)
                }
            })
        });

        const data = await response.json();

        if (data.success) {
            closeAddWorkerModal();
            refreshStatus();
            showToast('✅ Worker 添加成功！', 'success');
        } else {
            showToast('❌ 添加失败: ' + (data.error || '未知错误'), 'error');
        }
    } catch (error) {
        showToast('❌ 添加失败: ' + error.message, 'error');
    }
}

// Remove Worker Modal
function removeWorker() {
    const modal = document.getElementById('removeWorkerModal');
    const list = document.getElementById('workerSelectList');

    // Populate worker list
    list.innerHTML = state.workers
        .filter(w => w.status !== 'empty')
        .map(w => `
            <div class="worker-option" onclick="selectWorkerForRemoval(this, ${w.id})">
                <input type="radio" name="workerToRemove" value="${w.id}">
                <span>Worker #${w.id} (${w.status})</span>
            </div>
        `).join('');

    modal.classList.remove('hidden');
}

function selectWorkerForRemoval(element, workerId) {
    document.querySelectorAll('.worker-option').forEach(el => el.classList.remove('selected'));
    element.classList.add('selected');
    element.querySelector('input').checked = true;
}

function closeRemoveWorkerModal() {
    document.getElementById('removeWorkerModal').classList.add('hidden');
}

async function confirmRemoveWorker() {
    const selected = document.querySelector('input[name="workerToRemove"]:checked');
    if (!selected) {
        showToast('请选择要移除的 Worker', 'warn');
        return;
    }

    const workerId = parseInt(selected.value);
    const finishFirst = document.getElementById('finishBeforeRemove').checked;

    if (USE_MOCK) {
        // Mock mode: remove worker from list
        const index = MockData.workers.findIndex(w => w.id === workerId);
        if (index > -1) {
            if (MockData.workers.length <= 2) {
                showToast('❌ 至少需要保留 2 个 Worker', 'error');
                return;
            }
            MockData.workers.splice(index, 1);
            closeRemoveWorkerModal();
            refreshStatus();
            showToast(`✅ Worker #${workerId} 已移除！(Mock)`, 'success');
        }
        return;
    }

    try {
        const response = await fetch(`${API_BASE}/api/v1/worker/${workerId}/remove`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-API-Key': API_KEY
            },
            body: JSON.stringify({ finishFirst })
        });

        const data = await response.json();

        if (data.success) {
            closeRemoveWorkerModal();
            refreshStatus();
            showToast('✅ Worker 已移除！', 'success');
        } else {
            showToast('❌ 移除失败: ' + (data.error || '未知错误'), 'error');
        }
    } catch (error) {
        showToast('❌ 移除失败: ' + error.message, 'error');
    }
}

// Worker Actions
async function toggleWorker(workerId) {
    const worker = state.workers.find(w => w.id === workerId);
    if (!worker) return;

    const action = worker.status === 'running' ? 'pause' : 'resume';

    if (USE_MOCK) {
        // Mock mode: directly update worker status
        worker.status = action === 'pause' ? 'paused' : 'running';
        if (worker.status === 'paused') {
            worker.processing = 0;
            worker.load = 0;
        }
        refreshStatus();
        showToast(`✅ Worker ${action === 'pause' ? '已暂停' : '已恢复'}！(Mock)`, 'success');
        return;
    }

    try {
        const response = await fetch(`${API_BASE}/api/v1/worker/${workerId}/${action}`, {
            method: 'POST',
            headers: { 'X-API-Key': API_KEY }
        });

        const data = await response.json();

        if (data.success) {
            refreshStatus();
            showToast(`✅ Worker ${action === 'pause' ? '已暂停' : '已恢复'}！`, 'success');
        } else {
            showToast('❌ 操作失败: ' + (data.error || '未知错误'), 'error');
        }
    } catch (error) {
        showToast('❌ 操作失败: ' + error.message, 'error');
    }
}

async function restartWorker(workerId) {
    if (!confirm(`确定要重启 Worker #${workerId} 吗？`)) return;

    if (USE_MOCK) {
        // Mock mode: simulate restart
        const worker = state.workers.find(w => w.id === workerId);
        if (worker) {
            worker.status = 'running';
            worker.progress = 0;
            worker.errors = 0;
        }
        refreshStatus();
        showToast(`✅ Worker #${workerId} 重启成功！(Mock)`, 'success');
        return;
    }

    try {
        const response = await fetch(`${API_BASE}/api/v1/worker/${workerId}/restart`, {
            method: 'POST',
            headers: { 'X-API-Key': API_KEY }
        });

        const data = await response.json();

        if (data.success) {
            refreshStatus();
            showToast(`✅ Worker #${workerId} 重启成功！`, 'success');
        } else {
            showToast('❌ 重启失败: ' + (data.error || '未知错误'), 'error');
        }
    } catch (error) {
        showToast('❌ 重启失败: ' + error.message, 'error');
    }
}

async function restartAllWorkers() {
    if (!confirm('确定要重启所有 Workers 吗？当前任务将被中断。')) return;

    try {
        const response = await fetch(`${API_BASE}/api/v1/worker/restart`, {
            method: 'POST',
            headers: { 'X-API-Key': API_KEY }
        });

        const data = await response.json();

        if (data.success) {
            refreshStatus();
            showToast('✅ 所有 Workers 重启成功！', 'success');
        } else {
            showToast('❌ 重启失败: ' + (data.error || '未知错误'), 'error');
        }
    } catch (error) {
        showToast('❌ 重启失败: ' + error.message, 'error');
    }
}

async function stopAllWorkers() {
    if (!confirm('确定要停止所有 Workers 吗？队列任务将不会被处理。')) return;

    try {
        const response = await fetch(`${API_BASE}/api/v1/worker/stop`, {
            method: 'POST',
            headers: { 'X-API-Key': API_KEY }
        });

        const data = await response.json();

        if (data.success) {
            refreshStatus();
            showToast('✅ 所有 Workers 已停止！', 'success');
        } else {
            showToast('❌ 停止失败: ' + (data.error || '未知错误'), 'error');
        }
    } catch (error) {
        showToast('❌ 停止失败: ' + error.message, 'error');
    }
}

async function clearQueue() {
    if (!confirm('确定要清空任务队列吗？所有等待中的任务将被删除。')) return;

    try {
        const response = await fetch(`${API_BASE}/api/v1/worker/queue/clear`, {
            method: 'POST',
            headers: { 'X-API-Key': API_KEY }
        });

        const data = await response.json();

        if (data.success) {
            refreshStatus();
            showToast(`✅ 队列已清空！删除了 ${data.deletedCount || 0} 个任务`, 'success');
        } else {
            showToast('❌ 清空失败: ' + (data.error || '未知错误'), 'error');
        }
    } catch (error) {
        showToast('❌ 清空失败: ' + error.message, 'error');
    }
}

// Logs
async function loadWorkerLogs() {
    try {
        let logs;

        if (USE_MOCK) {
            // Use mock data for development/demo
            logs = MockData.getLogs();
        } else {
            // 使用聚合日志API获取所有Worker日志
            const response = await fetch(`${API_BASE}/api/v1/worker/logs/aggregate?limit=100`, {
                headers: { 'X-API-Key': API_KEY }
            });

            if (!response.ok) throw new Error('Failed to fetch logs');
            const data = await response.json();
            logs = data.data?.logs || data.logs || [];
        }

        state.logs = logs;
        renderLogs();
        updateLogWorkerFilter();
    } catch (error) {
        console.error('Error loading logs:', error);
        // 如果聚合API失败，回退到空日志显示
        state.logs = [];
        renderLogs();
    }
}

function renderLogs() {
    const container = document.getElementById('logsContainer');
    const workerFilter = document.getElementById('logWorkerFilter').value;
    const levelFilter = document.getElementById('logLevelFilter').value;
    const searchText = document.getElementById('logSearchInput').value.toLowerCase();

    let filteredLogs = state.logs;

    // Apply filters
    if (workerFilter !== 'all') {
        filteredLogs = filteredLogs.filter(log => log.workerId == workerFilter);
    }
    if (levelFilter !== 'all') {
        filteredLogs = filteredLogs.filter(log => log.level.toLowerCase() === levelFilter);
    }
    if (searchText) {
        filteredLogs = filteredLogs.filter(log => 
            log.message.toLowerCase().includes(searchText)
        );
    }

    if (filteredLogs.length === 0) {
        container.innerHTML = '<div class="log-entry loading">暂无匹配日志</div>';
        return;
    }

    container.innerHTML = filteredLogs.map(log => `
        <div class="log-entry ${log.level.toLowerCase() === 'error' ? 'highlight' : ''}">
            <span class="log-time">${formatTime(log.timestamp)}</span>
            <span class="log-worker">[W${log.workerId || '-'}]</span>
            <span class="log-level ${log.level.toLowerCase()}">${log.level}</span>
            <span class="log-message">${escapeHtml(log.message)}</span>
        </div>
    `).join('');

    // Auto-scroll to bottom
    container.scrollTop = container.scrollHeight;
}

function updateLogWorkerFilter() {
    const select = document.getElementById('logWorkerFilter');
    const workerIds = [...new Set(state.logs.map(log => log.workerId).filter(Boolean))];

    select.innerHTML = '<option value="all">全部 Workers</option>' +
        workerIds.map(id => `<option value="${id}">Worker #${id}</option>`).join('');
}

function filterLogs() {
    renderLogs();
}

function viewWorkerLogs(workerId) {
    document.getElementById('logWorkerFilter').value = workerId;
    filterLogs();
    document.getElementById('logsContainer').scrollIntoView({ behavior: 'smooth' });
}

function clearLogs() {
    if (!confirm('确定要清空所有日志吗？')) return;
    state.logs = [];
    renderLogs();
}

// Charts
function initializeCharts() {
    // Speed Chart
    state.charts.speed = new Chart(document.getElementById('speedChart'), {
        type: 'line',
        data: {
            labels: [],
            datasets: [{
                label: '处理速度/min',
                data: [],
                borderColor: '#3b82f6',
                backgroundColor: 'rgba(59, 130, 246, 0.1)',
                fill: true,
                tension: 0.4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { display: false },
                y: { beginAtZero: true, grid: { color: '#334155' } }
            }
        }
    });

    // Queue Chart
    state.charts.queue = new Chart(document.getElementById('queueChart'), {
        type: 'line',
        data: {
            labels: [],
            datasets: [{
                label: '队列长度',
                data: [],
                borderColor: '#f59e0b',
                backgroundColor: 'rgba(245, 158, 11, 0.1)',
                fill: true,
                tension: 0.4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { display: false },
                y: { beginAtZero: true, grid: { color: '#334155' } }
            }
        }
    });

    // Success Chart (Doughnut)
    state.charts.success = new Chart(document.getElementById('successChart'), {
        type: 'doughnut',
        data: {
            labels: ['成功', '失败'],
            datasets: [{
                data: [0, 0],
                backgroundColor: ['#10b981', '#ef4444'],
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { color: '#94a3b8' }
                }
            }
        }
    });

    // Load Chart (Bar)
    state.charts.load = new Chart(document.getElementById('loadChart'), {
        type: 'bar',
        data: {
            labels: [],
            datasets: [{
                label: '负载',
                data: [],
                backgroundColor: '#a855f7'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                x: { grid: { display: false } },
                y: { beginAtZero: true, max: 100, grid: { color: '#334155' } }
            }
        }
    });
}

function updateCharts(data) {
    const now = new Date().toLocaleTimeString();

    // Update speed chart
    state.charts.speed.data.labels.push(now);
    state.charts.speed.data.datasets[0].data.push(data.processingSpeed || 0);
    if (state.charts.speed.data.labels.length > 20) {
        state.charts.speed.data.labels.shift();
        state.charts.speed.data.datasets[0].data.shift();
    }
    state.charts.speed.update('none');

    // Update queue chart
    state.charts.queue.data.labels.push(now);
    state.charts.queue.data.datasets[0].data.push(data.queueLength || 0);
    if (state.charts.queue.data.labels.length > 20) {
        state.charts.queue.data.labels.shift();
        state.charts.queue.data.datasets[0].data.shift();
    }
    state.charts.queue.update('none');

    // Update success chart
    state.charts.success.data.datasets[0].data = [
        data.successCount || 0,
        data.failCount || 0
    ];
    state.charts.success.update('none');

    // Update load chart
    if (data.workers && data.workers.length > 0) {
        state.charts.load.data.labels = data.workers.map(w => `W${w.id}`);
        state.charts.load.data.datasets[0].data = data.workers.map(w => w.load || 0);
    } else {
        state.charts.load.data.labels = ['No Workers'];
        state.charts.load.data.datasets[0].data = [0];
    }
    state.charts.load.update('none');
}

// Utility Functions
function formatTime(timestamp) {
    if (!timestamp) return '-';
    return new Date(timestamp).toLocaleTimeString();
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function showToast(message, type = 'info') {
    // Simple alert for now - can be enhanced with custom toast component
    alert(message);
}
